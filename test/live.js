/**
 * Live checks against the real Coupang Partners API - `node test/live.js`.
 *
 * test/check.js covers everything that can be proven offline. This file covers
 * the one thing it cannot: that a real 200 response unwraps into the items the
 * node claims to produce.
 *
 * Needs a .env (see .env.example). Spends exactly 3 API calls and prints the
 * count before spending any of them, because Coupang suspends an account for
 * 24 hours past roughly 30 calls per hour and permanently after three strikes.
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
	unwrapResponse,
} = require('../dist/nodes/coupang-partners/GenericFunctions');

const CALL_BUDGET = 3;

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

(async () => {
	process.stdout.write(
		`이 스크립트는 쿠팡 API를 정확히 ${CALL_BUDGET}회 호출합니다.\n` +
			'시간당 약 30회를 넘기면 24시간 정지되므로 반복 실행하지 마세요.\n\n',
	);

	// 1. Goldbox - no parameters, so it proves auth works and `data` is an array.
	{
		const response = await call(
			'GET',
			'/products/goldbox',
			subId ? { subId } : {},
		);
		assert.strictEqual(String(response.rCode), '0', `rCode=${response.rCode}`);

		const items = unwrapResponse('getGoldbox', response);
		assert.ok(items.length > 0, 'goldbox returned no products');
		assert.ok(items[0].productId, 'first item has no productId');
		assert.ok(items[0].productUrl, 'first item has no tracking URL');
		assert.strictEqual(
			items.length,
			response.data.length,
			'one item per record',
		);
		ok(`goldbox: ${items.length} items, one per record (auth + array unwrap)`);
	}

	// 2. Search - the only operation whose payload nests products under a shared
	//    landing URL, and the only one that puts a Korean keyword in the signature.
	{
		const response = await call('GET', '/products/search', {
			keyword: '노트북',
			limit: 3,
			...(subId ? { subId } : {}),
		});
		assert.strictEqual(String(response.rCode), '0', `rCode=${response.rCode}`);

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
	{
		const response = await call(
			'POST',
			'/deeplink',
			{},
			{
				coupangUrls: ['https://www.coupang.com/vp/products/184614775'],
				...(subId ? { subId } : {}),
			},
		);
		assert.strictEqual(String(response.rCode), '0', `rCode=${response.rCode}`);

		const items = unwrapResponse('createDeeplink', response);
		assert.strictEqual(items.length, 1);
		assert.ok(items[0].shortenUrl, 'no shortenUrl in deeplink response');
		ok(`deeplink: POST signed correctly, got ${items[0].shortenUrl}`);
	}

	process.stdout.write(`\nlive checks passed (${spent} API calls spent)\n`);
})().catch((error) => {
	process.stderr.write(`\nFAILED after ${spent} call(s): ${error.message}\n`);
	process.exit(1);
});
