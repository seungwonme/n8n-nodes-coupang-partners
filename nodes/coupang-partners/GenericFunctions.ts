import {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	INode,
	JsonObject,
	NodeApiError,
	NodeOperationError,
	sleep,
} from 'n8n-workflow';
import {
	COUPANG_API_PATH,
	COUPANG_BASE_URL,
} from '../../credentials/CoupangPartnersApi.credentials';

/** Reports return at most this many records per page. */
export const REPORT_PAGE_SIZE = 1000;

/** Backstop so a malformed response can never spin the pagination loop forever. */
const MAX_PAGES = 100;

interface CoupangHttpError {
	httpCode?: string;
	statusCode?: number;
	response?: { status?: number; body?: IDataObject; data?: IDataObject };
	/** n8n stashes the parsed response body here once it wraps an error itself. */
	context?: { data?: IDataObject };
	cause?: {
		response?: { status?: number; body?: IDataObject; data?: IDataObject };
	};
}

/**
 * The API answers documented failures with `{ rCode, rMessage }` but the gateway
 * rejects bad keys with `{ code, message, transactionId }`, so both are read.
 * Verified live: an unregistered key returns 401 with
 * `{"code":"ERROR","message":"Specified key is not registered."}`.
 */
function extractApiMessage(err: CoupangHttpError): string {
	const payload = (err.response?.body ??
		err.response?.data ??
		err.context?.data ??
		err.cause?.response?.body ??
		err.cause?.response?.data ??
		{}) as IDataObject;

	return (
		(payload.rMessage as string) ||
		(payload.message as string) ||
		''
	).trim();
}

/**
 * Turns a failed request into an error that names the actual cause. The response
 * body is only readable here - by the time a caller could inspect it the request
 * has already thrown, which is why the old rCode check never ran.
 */
export function toCoupangError(
	node: INode,
	error: unknown,
	itemIndex: number,
): NodeApiError {
	const err = error as CoupangHttpError;

	const status = Number(
		err.httpCode ??
			err.statusCode ??
			err.response?.status ??
			err.cause?.response?.status ??
			0,
	);
	const apiMessage = extractApiMessage(err);

	if (status === 429) {
		return new NodeApiError(node, error as JsonObject, {
			message: 'Coupang Partners rate limit exceeded',
			description:
				'Coupang suspends an account for 24 hours after too many calls, and suspends it permanently after three such strikes. Stop the workflow, wait, and lower the call frequency before retrying.',
			httpCode: '429',
			itemIndex,
		});
	}

	// The gateway answers an unknown key or a bad signature with 401, not the 403
	// the API docs list. Signature failures are frequently just clock drift, since
	// the signed message carries a timestamp.
	if (status === 401) {
		return new NodeApiError(node, error as JsonObject, {
			message: apiMessage || 'Coupang Partners rejected the credentials',
			description:
				'Check the Access Key and Secret Key. This also fires when the server clock has drifted, because the HMAC signature covers a timestamp that Coupang validates.',
			httpCode: '401',
			itemIndex,
		});
	}

	if (status === 403) {
		return new NodeApiError(node, error as JsonObject, {
			message: apiMessage || 'Coupang Partners refused the request',
			description:
				'Confirm the Open API is enabled for this Partners account. An account serving a 24-hour suspension also answers with 403.',
			httpCode: '403',
			itemIndex,
		});
	}

	return new NodeApiError(node, error as JsonObject, {
		...(apiMessage ? { message: apiMessage } : {}),
		...(status ? { httpCode: String(status) } : {}),
		itemIndex,
	});
}

/**
 * Not every failure arrives as an HTTP error. Deeplink in particular answers
 * `200 OK` with `{ rCode: "400" }` in the body, so a response that is fine at the
 * transport layer still has to be checked before it is treated as data.
 * Verified live against the real API.
 */
export function assertOkEnvelope(
	node: INode,
	response: IDataObject,
	itemIndex: number,
): void {
	const rCode = response?.rCode;
	if (rCode === undefined || rCode === null) return;
	if (String(rCode) === '0') return;

	const rMessage = String(response.rMessage ?? '').trim();

	throw new NodeApiError(node, response as JsonObject, {
		message: rMessage || `Coupang Partners returned rCode ${rCode}`,
		description:
			'The request reached Coupang and returned HTTP 200, but the response body reports a failure.',
		httpCode: String(rCode),
		itemIndex,
	});
}

export async function coupangApiRequest(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	qs: IDataObject,
	itemIndex: number,
	body?: IDataObject,
): Promise<IDataObject> {
	let response: IDataObject;

	try {
		response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'coupangPartnersApi',
			{
				method,
				baseURL: COUPANG_BASE_URL,
				url: COUPANG_API_PATH + endpoint,
				qs,
				...(body ? { body } : {}),
				json: true,
			},
		)) as IDataObject;
	} catch (error) {
		throw toCoupangError(this.getNode(), error, itemIndex);
	}

	assertOkEnvelope(this.getNode(), response, itemIndex);

	return response;
}

/**
 * Walks every report page until a short page proves the end was reached.
 * `intervalMs` throttles the loop - reports allow 500 calls/hour and the
 * account-wide limit is far stricter, so an unpaced loop is a real hazard.
 */
export async function coupangApiRequestAllPages(
	this: IExecuteFunctions,
	endpoint: string,
	qs: IDataObject,
	itemIndex: number,
	intervalMs: number,
): Promise<IDataObject[]> {
	const records: IDataObject[] = [];

	for (let page = 0; page < MAX_PAGES; page++) {
		const response = await coupangApiRequest.call(
			this,
			'GET',
			endpoint,
			{ ...qs, page },
			itemIndex,
		);

		const data = Array.isArray(response.data)
			? (response.data as IDataObject[])
			: [];
		records.push(...data);

		if (data.length < REPORT_PAGE_SIZE) break;
		if (intervalMs > 0) await sleep(intervalMs);
	}

	return records;
}

/**
 * Splits the `{ rCode, rMessage, data }` envelope into one item per record.
 * The shape of `data` differs per operation, so this cannot be a blanket unwrap:
 * search nests its products under `productData` and adds a shared landing URL.
 *
 * The array and single-object branches are both load-bearing. The docs describe
 * reco as returning one object, but live it answers with an array of 20 - so the
 * shape is decided from the payload, never from the operation name.
 */
export function unwrapResponse(
	operation: string,
	response: IDataObject,
): IDataObject[] {
	const data = response?.data;

	if (data === undefined || data === null) return [response];

	if (operation === 'searchProducts') {
		const searchData = data as IDataObject;
		const products = searchData.productData as IDataObject[] | undefined;

		// `srpLinkOnly` returns the landing URL without any product rows.
		if (!Array.isArray(products) || products.length === 0) {
			return [{ landingUrl: searchData.landingUrl }];
		}

		return products.map((product) => ({
			...product,
			landingUrl: searchData.landingUrl,
		}));
	}

	if (Array.isArray(data)) return data as IDataObject[];

	return [data as IDataObject];
}

/**
 * Accepts both an n8n dateTime (ISO 8601) and a raw `yyyyMMdd` string.
 * The leading date of an ISO string is taken verbatim so the day the user
 * picked in the UI is the day that gets queried, regardless of server timezone.
 */
export function toYyyyMmDd(
	node: INode,
	value: string,
	fieldName: string,
	itemIndex: number,
): string {
	const trimmed = (value ?? '').trim();

	const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (isoMatch) return `${isoMatch[1]}${isoMatch[2]}${isoMatch[3]}`;

	if (/^\d{8}$/.test(trimmed)) return trimmed;

	throw new NodeOperationError(
		node,
		`${fieldName} must be a date or a yyyyMMdd string, got "${value}"`,
		{ itemIndex },
	);
}

/** Today in KST - Coupang dates its reports by Korean calendar day. */
function kstToday(): Date {
	const now = new Date();
	return new Date(now.getTime() + 9 * 60 * 60 * 1000);
}

function formatUtc(date: Date): string {
	return (
		`${date.getUTCFullYear()}` +
		`${String(date.getUTCMonth() + 1).padStart(2, '0')}` +
		`${String(date.getUTCDate()).padStart(2, '0')}`
	);
}

function shiftDays(date: Date, days: number): Date {
	return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * Preset windows are all fixed-length and inclusive of both ends, so none of
 * them can exceed the 30-day (reports) or 14-day (ads reports) API cap.
 * Calendar-month presets are deliberately absent - a 31-day month would breach it.
 */
export function resolveDateRange(
	preset: string,
): { startDate: string; endDate: string } | undefined {
	const today = kstToday();

	switch (preset) {
		case 'today':
			return { startDate: formatUtc(today), endDate: formatUtc(today) };
		case 'yesterday': {
			const yesterday = shiftDays(today, -1);
			return { startDate: formatUtc(yesterday), endDate: formatUtc(yesterday) };
		}
		case 'last7':
			return {
				startDate: formatUtc(shiftDays(today, -6)),
				endDate: formatUtc(today),
			};
		case 'last14':
			return {
				startDate: formatUtc(shiftDays(today, -13)),
				endDate: formatUtc(today),
			};
		case 'last30':
			return {
				startDate: formatUtc(shiftDays(today, -29)),
				endDate: formatUtc(today),
			};
		default:
			return undefined;
	}
}

function parseYyyyMmDd(value: string): Date {
	return new Date(
		Date.UTC(
			Number(value.slice(0, 4)),
			Number(value.slice(4, 6)) - 1,
			Number(value.slice(6, 8)),
		),
	);
}

/**
 * Rejects out-of-range windows before spending a call. The account-wide limit
 * is 30 calls/hour, so a request that the API is certain to refuse is expensive.
 */
export function assertDateRange(
	node: INode,
	startDate: string,
	endDate: string,
	maxSpanDays: number,
	minDate: string,
	itemIndex: number,
): void {
	const start = parseYyyyMmDd(startDate);
	const end = parseYyyyMmDd(endDate);

	if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
		throw new NodeOperationError(
			node,
			`Invalid date range: ${startDate} - ${endDate}`,
			{ itemIndex },
		);
	}

	if (start > end) {
		throw new NodeOperationError(
			node,
			`Start Date (${startDate}) is after End Date (${endDate})`,
			{ itemIndex },
		);
	}

	if (startDate < minDate) {
		throw new NodeOperationError(
			node,
			`Start Date must be ${minDate} or later, got ${startDate}`,
			{ itemIndex },
		);
	}

	const spanDays =
		Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;

	if (spanDays > maxSpanDays) {
		throw new NodeOperationError(
			node,
			`Coupang allows at most ${maxSpanDays} days per request, got ${spanDays} (${startDate} - ${endDate})`,
			{ itemIndex },
		);
	}
}

/** Accepts an n8n multi-value list, and still parses the pre-0.2.0 comma string. */
export function toUrlList(value: string | string[]): string[] {
	const parts = Array.isArray(value)
		? value
		: String(value ?? '').split(/[,\n]/);

	return parts.map((part) => part.trim()).filter((part) => part !== '');
}
