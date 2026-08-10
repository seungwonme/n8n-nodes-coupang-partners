import { createHmac } from 'crypto';
import {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';

export const COUPANG_BASE_URL = 'https://api-gateway.coupang.com';
export const COUPANG_API_PATH =
	'/v2/providers/affiliate_open_api/apis/openapi/v1';

/**
 * Signed date in the `YYMMDDTHHMMSSZ` (GMT) format the API expects.
 * `2026-01-05T15:30:22.123Z` -> `260105T153022Z`
 */
export function buildSignedDate(now: Date): string {
	return now
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '')
		.slice(2);
}

/**
 * Serialise query params the same way for the signature and the request URL.
 * Coupang signs the literal query string, so both sides must encode identically.
 */
export function buildQueryString(
	qs: Record<string, string | number | boolean | undefined | null>,
): string {
	return Object.entries(qs)
		.filter(
			([, value]) => value !== undefined && value !== null && value !== '',
		)
		.map(
			([key, value]) =>
				`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`,
		)
		.join('&');
}

export function buildAuthorizationHeader(
	method: string,
	path: string,
	queryString: string,
	accessKey: string,
	secretKey: string,
	now: Date,
): string {
	const signedDate = buildSignedDate(now);
	const message = signedDate + method + path + queryString;
	const signature = createHmac('sha256', secretKey)
		.update(message)
		.digest('hex');

	return `CEA algorithm=HmacSHA256, access-key=${accessKey}, signed-date=${signedDate}, signature=${signature}`;
}

export class CoupangPartnersApi implements ICredentialType {
	name = 'coupangPartnersApi';

	displayName = 'Coupang Partners API';

	documentationUrl = 'https://partners.coupang.com/#help/open-api';

	properties: INodeProperties[] = [
		{
			displayName:
				'Issue keys at Coupang Partners > 도움말 > Open API. Both keys are secrets - never share them.',
			name: 'setupNotice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'Access Key',
			name: 'accessKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'The Access Key issued by Coupang Partners',
		},
		{
			displayName: 'Secret Key',
			name: 'secretKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'The Secret Key issued by Coupang Partners',
		},
	];

	/**
	 * Coupang signs `signedDate + method + path + queryString` per request, so the
	 * signature cannot be expressed declaratively. Folding `qs` into the URL here
	 * guarantees the signed string is byte-identical to what actually gets sent.
	 */
	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const [urlWithoutQuery, inlineQuery] = (requestOptions.url ?? '').split(
			'?',
		);

		const path = urlWithoutQuery.startsWith('http')
			? new URL(urlWithoutQuery).pathname
			: urlWithoutQuery;

		const queryString = [
			inlineQuery ?? '',
			buildQueryString((requestOptions.qs ?? {}) as Record<string, string>),
		]
			.filter((part) => part !== '')
			.join('&');

		requestOptions.url =
			urlWithoutQuery + (queryString ? `?${queryString}` : '');
		delete requestOptions.qs;

		requestOptions.headers = {
			...requestOptions.headers,
			Authorization: buildAuthorizationHeader(
				(requestOptions.method ?? 'GET').toUpperCase(),
				path,
				queryString,
				credentials.accessKey as string,
				credentials.secretKey as string,
				new Date(),
			),
			'Content-Type': 'application/json',
		};

		return requestOptions;
	}

	// Goldbox takes no parameters, so it is the cheapest call that still proves
	// the key pair signs correctly. Counts against the hourly rate limit.
	test: ICredentialTestRequest = {
		request: {
			baseURL: COUPANG_BASE_URL,
			url: `${COUPANG_API_PATH}/products/goldbox`,
		},
	};
}
