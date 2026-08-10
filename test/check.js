/**
 * Runnable checks for the logic that is not obvious by reading: HMAC signing,
 * date handling and response unwrapping. No framework - `node test/check.js`.
 *
 * Expected values come from the API doc in docs/coupang-api.md, so a drift
 * between the node and the documented contract fails here.
 */
const assert = require('assert');
const crypto = require('crypto');

const {
	CoupangPartnersApi,
	buildSignedDate,
	buildQueryString,
	buildAuthorizationHeader,
	COUPANG_BASE_URL,
	COUPANG_API_PATH,
} = require('../dist/credentials/CoupangPartnersApi.credentials');
const {
	assertDateRange,
	assertOkEnvelope,
	resolveDateRange,
	toCoupangError,
	toUrlList,
	toYyyyMmDd,
	unwrapResponse,
} = require('../dist/nodes/coupang-partners/GenericFunctions');
const {
	ProductsFields,
} = require('../dist/nodes/coupang-partners/Descriptions/products');

const node = {
	name: 'Coupang Partners',
	type: 'coupangPartners',
	typeVersion: 1,
};
let checks = 0;
const ok = (label) => {
	checks++;
	process.stdout.write(`  ok  ${label}\n`);
};

/** Independent port of the reference implementation in the API doc. */
function referenceAuthorization(method, url, secretKey, accessKey, datetime) {
	const [path, query] = url.split('?');
	const message = datetime + method + path + (query || '');
	const signature = crypto
		.createHmac('sha256', secretKey)
		.update(message)
		.digest('hex');
	return `CEA algorithm=HmacSHA256, access-key=${accessKey}, signed-date=${datetime}, signature=${signature}`;
}

// --- HMAC signing ------------------------------------------------------------

assert.strictEqual(
	buildSignedDate(new Date('2026-01-05T15:30:22.123Z')),
	'260105T153022Z',
);
assert.match(buildSignedDate(new Date()), /^\d{6}T\d{6}Z$/);
ok('signed date matches the documented YYMMDDTHHMMSSZ format');

{
	const datetime = '260105T153022Z';
	const path = `${COUPANG_API_PATH}/products/bestcategories/1001`;
	const query = 'limit=20&subId=my-blog';
	assert.strictEqual(
		buildAuthorizationHeader(
			'GET',
			path,
			query,
			'ACC',
			'SEC',
			new Date('2026-01-05T15:30:22.123Z'),
		),
		referenceAuthorization('GET', `${path}?${query}`, 'SEC', 'ACC', datetime),
	);
	ok('authorization header matches the reference implementation from the doc');
}

// Korean keywords must percent-encode, never form-encode: `+` would reach the
// API as a literal plus once the signature is computed over the same string.
assert.strictEqual(
	buildQueryString({ keyword: '게이밍 노트북' }),
	'keyword=%EA%B2%8C%EC%9D%B4%EB%B0%8D%20%EB%85%B8%ED%8A%B8%EB%B6%81',
);
assert.strictEqual(
	buildQueryString({ a: 1, skipped: '', alsoSkipped: undefined, b: false }),
	'a=1&b=false',
);
ok('query string encodes spaces as %20 and drops empty params');

// --- authenticate(): the signed string must equal the string actually sent ---

(async () => {
	const credential = new CoupangPartnersApi();

	const requestOptions = {
		method: 'GET',
		baseURL: COUPANG_BASE_URL,
		url: `${COUPANG_API_PATH}/products/search`,
		qs: { keyword: '노트북', limit: 10, srpLinkOnly: false, subId: '' },
		json: true,
	};

	const signed = await credential.authenticate(
		{ accessKey: 'ACC', secretKey: 'SEC' },
		requestOptions,
	);

	assert.strictEqual(signed.qs, undefined, 'qs must be folded into the url');
	assert.strictEqual(
		signed.url,
		`${COUPANG_API_PATH}/products/search?keyword=%EB%85%B8%ED%8A%B8%EB%B6%81&limit=10&srpLinkOnly=false`,
		'empty subId must not reach the URL',
	);

	const datetime = signed.headers.Authorization.match(/signed-date=([^,]+)/)[1];
	assert.strictEqual(
		signed.headers.Authorization,
		referenceAuthorization('GET', signed.url, 'SEC', 'ACC', datetime),
		'signature must cover exactly the path and query that get sent',
	);
	ok('authenticate signs the same query string it puts on the request');

	// A POST body must not leak into the signature.
	const postOptions = {
		method: 'POST',
		baseURL: COUPANG_BASE_URL,
		url: `${COUPANG_API_PATH}/deeplink`,
		body: { coupangUrls: ['https://www.coupang.com/vp/products/1'] },
		json: true,
	};
	const signedPost = await credential.authenticate(
		{ accessKey: 'ACC', secretKey: 'SEC' },
		postOptions,
	);
	const postDatetime =
		signedPost.headers.Authorization.match(/signed-date=([^,]+)/)[1];
	assert.strictEqual(
		signedPost.headers.Authorization,
		referenceAuthorization(
			'POST',
			`${COUPANG_API_PATH}/deeplink`,
			'SEC',
			'ACC',
			postDatetime,
		),
	);
	assert.deepStrictEqual(
		signedPost.body,
		postOptions.body,
		'body must survive signing',
	);
	ok('POST signs method and path without the body');

	// The credential test target must be a real, parameterless endpoint.
	assert.strictEqual(
		credential.test.request.url,
		`${COUPANG_API_PATH}/products/goldbox`,
	);
	ok('credential test calls the parameterless goldbox endpoint');
})()
	.then(runSyncChecks)
	.then(() => {
		process.stdout.write(`\n${checks} checks passed\n`);
	})
	.catch((error) => {
		process.stderr.write(`\nFAILED: ${error.message}\n`);
		process.exit(1);
	});

function runSyncChecks() {
	// --- date conversion -----------------------------------------------------

	// The wall-clock day the user picked must survive, whatever the server timezone.
	assert.strictEqual(
		toYyyyMmDd(node, '2024-01-31T00:00:00.000+09:00', 'Start Date', 0),
		'20240131',
	);
	assert.strictEqual(
		toYyyyMmDd(node, '2024-01-31T23:00:00.000Z', 'Start Date', 0),
		'20240131',
	);
	assert.strictEqual(toYyyyMmDd(node, '20240131', 'Start Date', 0), '20240131');
	assert.throws(
		() => toYyyyMmDd(node, '31/01/2024', 'Start Date', 0),
		/yyyyMMdd/,
	);
	ok('dates accept ISO and yyyyMMdd, and reject anything else');

	// --- presets stay inside the documented caps ------------------------------

	const spanOf = (range) => {
		const parse = (v) =>
			Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8));
		return (parse(range.endDate) - parse(range.startDate)) / 86400000 + 1;
	};

	assert.strictEqual(spanOf(resolveDateRange('today')), 1);
	assert.strictEqual(spanOf(resolveDateRange('yesterday')), 1);
	assert.strictEqual(spanOf(resolveDateRange('last7')), 7);
	assert.strictEqual(spanOf(resolveDateRange('last14')), 14);
	assert.strictEqual(spanOf(resolveDateRange('last30')), 30);
	assert.strictEqual(resolveDateRange('custom'), undefined);
	ok('every preset window is fixed length and within the 30-day cap');

	// Ads reports only ever offer presets of 14 days or fewer.
	for (const preset of ['today', 'yesterday', 'last7', 'last14']) {
		assert.ok(spanOf(resolveDateRange(preset)) <= 14, preset);
	}
	ok('ads report presets stay within the 14-day cap');

	// --- range validation -----------------------------------------------------

	assert.doesNotThrow(() =>
		assertDateRange(node, '20240101', '20240130', 30, '20181101', 0),
	);
	assert.throws(
		() => assertDateRange(node, '20240101', '20240131', 30, '20181101', 0),
		/at most 30 days/,
		'31 days must be refused before spending an API call',
	);
	assert.throws(
		() => assertDateRange(node, '20240101', '20240115', 14, '20211025', 0),
		/at most 14 days/,
	);
	assert.throws(
		() => assertDateRange(node, '20240131', '20240101', 30, '20181101', 0),
		/after End Date/,
	);
	assert.throws(
		() => assertDateRange(node, '20180101', '20180105', 30, '20181101', 0),
		/20181101 or later/,
	);
	assert.throws(
		() => assertDateRange(node, '20211001', '20211005', 14, '20211025', 0),
		/20211025 or later/,
	);
	ok('out-of-range windows are refused locally, not by the API');

	// --- response unwrapping --------------------------------------------------

	assert.deepStrictEqual(
		unwrapResponse('getGoldbox', {
			rCode: '0',
			data: [{ productId: 1 }, { productId: 2 }],
		}),
		[{ productId: 1 }, { productId: 2 }],
		'array payloads become one item per record',
	);

	assert.deepStrictEqual(
		unwrapResponse('searchProducts', {
			data: { landingUrl: 'https://srp', productData: [{ productId: 1 }] },
		}),
		[{ productId: 1, landingUrl: 'https://srp' }],
		'search products are lifted out and keep the shared landing URL',
	);

	assert.deepStrictEqual(
		unwrapResponse('searchProducts', { data: { landingUrl: 'https://srp' } }),
		[{ landingUrl: 'https://srp' }],
		'srpLinkOnly returns the landing URL alone',
	);

	assert.deepStrictEqual(
		unwrapResponse('getRecommended', { data: { productId: 7 } }),
		[{ productId: 7 }],
		'reco returns a single object, not an array',
	);

	assert.deepStrictEqual(
		unwrapResponse('getClicks', { rCode: '0', rMessage: '' }),
		[{ rCode: '0', rMessage: '' }],
		'a payload without data falls back to the envelope',
	);
	ok('each response shape unwraps to the right items');

	// --- deeplink URL input ---------------------------------------------------

	assert.deepStrictEqual(toUrlList(['https://a', ' https://b ']), [
		'https://a',
		'https://b',
	]);
	assert.deepStrictEqual(toUrlList('https://a,https://b'), [
		'https://a',
		'https://b',
	]);
	assert.deepStrictEqual(toUrlList('https://a\nhttps://b'), [
		'https://a',
		'https://b',
	]);
	assert.deepStrictEqual(toUrlList(''), []);
	ok('deeplink accepts a list and still parses the pre-0.2.0 comma string');

	// --- option tables match the API doc --------------------------------------

	const documentedCategories = {
		1001: '여성패션',
		1002: '남성패션',
		1010: '뷰티',
		1011: '출산/유아동',
		1012: '식품',
		1013: '주방용품',
		1014: '생활용품',
		1015: '홈인테리어',
		1016: '가전디지털',
		1017: '스포츠/레저',
		1018: '자동차용품',
		1019: '도서/음반/DVD',
		1020: '완구/취미',
		1021: '문구/오피스',
		1024: '헬스/건강식품',
		1025: '국내여행',
		1026: '해외여행',
		1029: '반려동물용품',
		1030: '유아동패션',
	};
	const documentedBrands = {
		1001: '탐사',
		1002: '코멧',
		1003: 'Gomgom',
		1004: '줌',
		1006: '곰곰',
		1007: '꼬리별',
		1008: '베이스알파에센셜',
		1010: '비타할로',
		1011: '비지엔젤',
	};

	const optionsOf = (name) =>
		Object.fromEntries(
			ProductsFields.find((f) => f.name === name).options.map((o) => [
				o.value,
				o.name,
			]),
		);

	assert.deepStrictEqual(optionsOf('categoryId'), documentedCategories);
	assert.deepStrictEqual(optionsOf('brandId'), documentedBrands);
	ok('category and brand dropdowns match the documented code tables');

	// --- error mapping ---------------------------------------------------------
	// Shapes below were captured from live responses, not from the docs: the
	// gateway rejects an unknown key with 401 and a `{code, message}` body, while
	// the docs only describe 403 and `{rCode, rMessage}`.

	const httpError = (status, body, nest) =>
		nest
			? { cause: { response: { status, body } } }
			: { httpCode: String(status), response: { status, body } };

	{
		const err = toCoupangError(
			node,
			httpError(401, {
				code: 'ERROR',
				message: 'Specified key is not registered.',
			}),
			0,
		);
		assert.strictEqual(err.httpCode, '401');
		assert.strictEqual(err.message, 'Specified key is not registered.');
		assert.match(err.description, /clock has drifted/);
		ok('401 surfaces the gateway message instead of a generic auth error');
	}

	{
		const err = toCoupangError(node, httpError(429, {}), 0);
		assert.strictEqual(err.httpCode, '429');
		assert.match(err.message, /rate limit exceeded/);
		assert.match(err.description, /24 hours/);
		ok('429 warns about the suspension thresholds');
	}

	{
		// Documented envelope still wins when the API sends one.
		const err = toCoupangError(
			node,
			httpError(400, { rCode: '400', rMessage: 'Invalid Category Id' }),
			0,
		);
		assert.strictEqual(err.httpCode, '400');
		assert.strictEqual(err.message, 'Invalid Category Id');
		ok('rMessage from the documented envelope is preserved');
	}

	{
		// n8n sometimes hands the original response down under `cause`.
		const err = toCoupangError(
			node,
			httpError(401, { message: 'Specified key is not registered.' }, true),
			0,
		);
		assert.strictEqual(err.httpCode, '401');
		assert.strictEqual(err.message, 'Specified key is not registered.');
		ok('error payload is found even when nested under cause');
	}

	{
		// What n8n actually throws: it wraps the axios error itself and moves the
		// parsed body onto `context.data`, so `response.data` is already gone by
		// the time this node sees it. Confirmed by running the node under n8n.
		const err = toCoupangError(
			node,
			{
				httpCode: '401',
				context: {
					data: { code: 'ERROR', message: 'Specified key is not registered.' },
				},
			},
			0,
		);
		assert.strictEqual(err.httpCode, '401');
		assert.strictEqual(err.message, 'Specified key is not registered.');
		ok('error payload is found on a pre-wrapped n8n error (context.data)');
	}

	// --- body-level failures on an HTTP 200 -----------------------------------
	// Deeplink really does answer 200 with {rCode:"400", rMessage:"url convert
	// failed"} for a delisted product, so transport success is not enough.

	assert.doesNotThrow(() =>
		assertOkEnvelope(node, { rCode: '0', rMessage: '', data: [] }, 0),
	);
	assert.doesNotThrow(
		() => assertOkEnvelope(node, { data: [] }, 0),
		'a payload without rCode must pass through',
	);
	assert.throws(
		() =>
			assertOkEnvelope(
				node,
				{ rCode: '400', rMessage: 'url convert failed' },
				0,
			),
		/url convert failed/,
		'a 200 carrying rCode 400 must not be treated as data',
	);
	assert.throws(
		() => assertOkEnvelope(node, { rCode: 500 }, 0),
		/rCode 500/,
		'numeric rCode without rMessage still fails',
	);
	ok('HTTP 200 with a non-zero rCode is rejected (deeplink returns this)');
}
