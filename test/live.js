/**
 * Live checks against the real Coupang Partners API - `node test/live.js`.
 *
 * test/check.js covers everything that can be proven offline. This file covers
 * the one thing it cannot: that a real 200 response unwraps into the items the
 * node claims to produce.
 *
 * Needs a .env (see .env.example). A full run spends 5 API calls and a single
 * step spends 1-2; the budget is enforced in code and the count is reported on
 * exit. Coupang suspends an account for 24 hours past roughly 30 calls per hour
 * and permanently after three strikes, so do not loop this.
 *
 *   node test/live.js            모든 단계
 *   node test/live.js deeplink   한 단계만
 *                                (goldbox / search / deeplink / reco / reports)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
	buildAuthorizationHeader,
	buildQueryString,
	COUPANG_BASE_URL,
	COUPANG_API_PATH,
} = require('../dist/credentials/CoupangPartnersApi.credentials');
const {
	resolveDateRange,
	unwrapResponse,
} = require('../dist/nodes/coupang-partners/GenericFunctions');

/** goldbox, search, deeplink, reco, reports - plus one spare for a solo rerun. */
const CALL_BUDGET = 6;

/**
 * The deeplink step needs a product that is live right now. The example URL in
 * the API doc is already delisted - it answers `rCode 400 "url convert failed"` -
 * so the URL is built from a product goldbox just returned instead of being
 * hardcoded. COUPANG_TEST_PRODUCT_URL overrides it.
 */
const productUrlFor = (productId) =>
	`https://www.coupang.com/vp/products/${productId}`;

/** Set by the goldbox step so deeplink can convert a product known to be live. */
let liveProductUrl = null;

/** Minimal .env reader - not worth a dependency for three keys. */
function loadEnv() {
	const file = path.join(__dirname, '..', '.env');
	if (!fs.existsSync(file)) return {};

	const out = {};
	for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
		const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
		if (!match) continue;
		out[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
	}
	return out;
}

const env = { ...loadEnv(), ...process.env };
const accessKey = env.COUPANG_ACCESS_KEY;
const secretKey = env.COUPANG_SECRET_KEY;
const subId = env.COUPANG_SUB_ID || '';
const deeplinkUrlOverride = env.COUPANG_TEST_PRODUCT_URL || '';

if (!accessKey || !secretKey) {
	process.stderr.write(
		'COUPANG_ACCESS_KEY and COUPANG_SECRET_KEY are not set.\n' +
			'  cp .env.example .env   then fill both values.\n',
	);
	process.exit(1);
}

let spent = 0;

async function call(method, endpoint, qs = {}, body) {
	if (spent >= CALL_BUDGET) {
		throw new Error(`call budget of ${CALL_BUDGET} exhausted`);
	}
	spent++;

	const fullPath = COUPANG_API_PATH + endpoint;
	const queryString = buildQueryString(qs);
	const url =
		COUPANG_BASE_URL + fullPath + (queryString ? `?${queryString}` : '');

	const response = await fetch(url, {
		method,
		headers: {
			Authorization: buildAuthorizationHeader(
				method,
				fullPath,
				queryString,
				accessKey,
				secretKey,
				new Date(),
			),
			'Content-Type': 'application/json',
		},
		...(body ? { body: JSON.stringify(body) } : {}),
	});

	const text = await response.text();
	if (!response.ok) {
		let detail = text.slice(0, 200);
		try {
			const parsed = JSON.parse(text);
			detail = parsed.rMessage || parsed.message || detail;
		} catch {
			/* keep the raw text */
		}
		throw new Error(`HTTP ${response.status} on ${endpoint} - ${detail}`);
	}

	return JSON.parse(text);
}

const ok = (label) => process.stdout.write(`  ok  ${label}\n`);

/**
 * A 200 does not mean success: deeplink answers 200 with `{ rCode: "400" }`.
 * Surface rMessage, otherwise a body-level failure reads as a bare number.
 */
function assertOkEnvelope(response, label) {
	if (String(response.rCode) === '0') return;
	const detail = String(response.rMessage ?? '').trim() || '(rMessage 없음)';
	throw new Error(`${label}: rCode=${response.rCode} - ${detail}`);
}

// `node test/live.js deeplink` reruns one step instead of spending the full budget.
const only = process.argv[2];
const runStep = (name) => !only || only === name;

(async () => {
	process.stdout.write(
		only
			? `${only} 단계만 실행합니다 (최대 ${CALL_BUDGET}회 호출).\n\n`
			: `이 스크립트는 쿠팡 API를 정확히 ${CALL_BUDGET}회 호출합니다.\n` +
					'시간당 약 30회를 넘기면 24시간 정지되므로 반복 실행하지 마세요.\n\n',
	);

	// 1. Goldbox - no parameters, so it proves auth works and `data` is an array.
	if (runStep('goldbox')) {
		const response = await call(
			'GET',
			'/products/goldbox',
			subId ? { subId } : {},
		);
		assertOkEnvelope(response, 'goldbox');

		const items = unwrapResponse('getGoldbox', response);
		assert.ok(items.length > 0, 'goldbox returned no products');
		assert.ok(items[0].productId, 'first item has no productId');
		assert.ok(items[0].productUrl, 'first item has no tracking URL');
		assert.strictEqual(
			items.length,
			response.data.length,
			'one item per record',
		);
		liveProductUrl = productUrlFor(items[0].productId);
		ok(`goldbox: ${items.length} items, one per record (auth + array unwrap)`);
	}

	// 2. Search - the only operation whose payload nests products under a shared
	//    landing URL, and the only one that puts a Korean keyword in the signature.
	if (runStep('search')) {
		const response = await call('GET', '/products/search', {
			keyword: '노트북',
			limit: 3,
			...(subId ? { subId } : {}),
		});
		assertOkEnvelope(response, 'search');

		const items = unwrapResponse('searchProducts', response);
		assert.ok(items.length > 0, 'search returned nothing');
		assert.ok(
			items.every((item) => item.landingUrl),
			'every search item must carry the shared landingUrl',
		);
		assert.strictEqual(
			items.length,
			response.data.productData.length,
			'productData must be lifted out one item per product',
		);
		ok(
			`search: ${items.length} items lifted from data.productData with landingUrl`,
		);
		ok('korean keyword signs and returns 200 (percent-encoding is correct)');
	}

	// 3. Deeplink - the only POST, so it proves the signature covers method and
	//    path without the body leaking into it.
	if (runStep('deeplink')) {
		// Running this step alone skips goldbox, so fetch one live product first.
		if (!deeplinkUrlOverride && !liveProductUrl) {
			const goldbox = await call('GET', '/products/goldbox', {});
			assertOkEnvelope(goldbox, 'goldbox (deeplink용 상품 확보)');
			liveProductUrl = productUrlFor(goldbox.data[0].productId);
		}

		const targetUrl = deeplinkUrlOverride || liveProductUrl;
		const response = await call(
			'POST',
			'/deeplink',
			{},
			{
				coupangUrls: [targetUrl],
				...(subId ? { subId } : {}),
			},
		);
		assertOkEnvelope(response, 'deeplink');

		const items = unwrapResponse('createDeeplink', response);
		assert.strictEqual(items.length, 1);
		assert.ok(items[0].shortenUrl, 'no shortenUrl in deeplink response');
		ok(`deeplink: POST signed correctly, got ${items[0].shortenUrl}`);
	}

	// 4. Reco - the only operation the docs describe as returning a bare object
	//    instead of an array, so it is the one unwrap branch nothing else covers.
	if (runStep('reco')) {
		const response = await call(
			'GET',
			'/products/reco',
			subId ? { subId } : {},
		);
		assertOkEnvelope(response, 'reco');

		const shape = Array.isArray(response.data) ? 'array' : typeof response.data;
		const items = unwrapResponse('getRecommended', response);
		assert.ok(items.length > 0, 'reco returned nothing');
		assert.ok(items[0].productId, 'reco item has no productId');
		ok(`reco: data is ${shape}, unwrapped to ${items.length} item(s)`);
	}

	// 5. Reports - nine operations share this envelope and none had ever been
	//    called. Also exercises the Last 7 Days preset against the real API.
	if (runStep('reports')) {
		const range = resolveDateRange('last7');
		const response = await call('GET', '/reports/clicks', {
			startDate: range.startDate,
			endDate: range.endDate,
			...(subId ? { subId } : {}),
			page: 0,
		});
		assertOkEnvelope(response, 'reports/clicks');

		assert.ok(
			Array.isArray(response.data),
			`reports data must be an array, got ${typeof response.data}`,
		);
		const items = unwrapResponse('getClicks', response);
		assert.strictEqual(items.length, response.data.length);
		ok(
			`reports/clicks ${range.startDate}-${range.endDate}: ${items.length} rows, array envelope confirmed`,
		);
		if (items.length > 0) {
			ok(`reports row keys: ${Object.keys(items[0]).join(', ')}`);
		}
	}

	process.stdout.write(`\nlive checks passed (${spent} API calls spent)\n`);
})().catch((error) => {
	process.stderr.write(`\nFAILED after ${spent} call(s): ${error.message}\n`);
	process.exit(1);
});
