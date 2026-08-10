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

/**
 * Turns a failed request into an error that names the actual cause.
 * Coupang answers errors with an HTTP status, so `rMessage` is only readable
 * here - by the time a caller inspects the response body the request already threw.
 */
function toCoupangError(
	node: INode,
	error: unknown,
	itemIndex: number,
): NodeApiError {
	const err = error as {
		httpCode?: string;
		statusCode?: number;
		response?: { status?: number; body?: IDataObject; data?: IDataObject };
		message?: string;
	};

	const status = Number(
		err.httpCode ?? err.statusCode ?? err.response?.status ?? 0,
	);
	const payload = (err.response?.body ??
		err.response?.data ??
		{}) as IDataObject;
	const rMessage = (payload.rMessage as string) || '';

	if (status === 429) {
		return new NodeApiError(node, error as JsonObject, {
			message: 'Coupang Partners rate limit exceeded',
			description:
				'Coupang suspends an account for 24 hours after too many calls, and suspends it permanently after three such strikes. Stop the workflow, wait, and lower the call frequency before retrying.',
			httpCode: '429',
			itemIndex,
		});
	}

	if (status === 403) {
		return new NodeApiError(node, error as JsonObject, {
			message: rMessage || 'Coupang Partners rejected the credentials',
			description:
				'Check the Access Key and Secret Key, and confirm the Open API is enabled for this Partners account. A 24-hour suspension also answers with 403.',
			httpCode: '403',
			itemIndex,
		});
	}

	return new NodeApiError(node, error as JsonObject, {
		...(rMessage ? { message: rMessage } : {}),
		...(status ? { httpCode: String(status) } : {}),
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
	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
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
 * search nests its products and adds a shared landing URL, reco returns a single object.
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
