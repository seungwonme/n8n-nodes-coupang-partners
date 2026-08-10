import {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import {
	assertDateRange,
	coupangApiRequest,
	coupangApiRequestAllPages,
	resolveDateRange,
	toUrlList,
	toYyyyMmDd,
	unwrapResponse,
} from './GenericFunctions';
import { ProductsFields, ProductsOperations } from './Descriptions/products';
import {
	REPORTS_MAX_SPAN_DAYS,
	REPORTS_MIN_DATE,
	ReportsFields,
	ReportsOperations,
} from './Descriptions/reports';
import {
	ADS_REPORTS_MAX_SPAN_DAYS,
	ADS_REPORTS_MIN_DATE,
	AdsReportsFields,
	AdsReportsOperations,
} from './Descriptions/adsReports';
import { LinksFields, LinksOperations } from './Descriptions/links';

const REPORT_ENDPOINTS: Record<string, string> = {
	getClicks: '/reports/clicks',
	getOrders: '/reports/orders',
	getCancels: '/reports/cancels',
	getCommission: '/reports/commission',
	getImpressionClick: '/reports/ads/impression-click',
	getAdsOrders: '/reports/ads/orders',
	getAdsCancels: '/reports/ads/cancels',
	getAdsEcpm: '/reports/ads/performance',
	getAdsCommission: '/reports/ads/commission',
};

export class CoupangPartners implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Coupang Partners',
		name: 'coupangPartners',
		icon: 'file:coupang-partners.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
		description: 'Interact with Coupang Partners Open API',
		defaults: {
			name: 'Coupang Partners',
		},
		usableAsTool: true,
		inputs: ['main'],
		outputs: ['main'],
		credentials: [
			{
				name: 'coupangPartnersApi',
				required: true,
			},
		],
		properties: [
			{
				displayName:
					'Coupang suspends an account for 24 hours past roughly 30 calls per hour, and permanently after three suspensions. Keep schedules infrequent and avoid putting this node inside a tight loop.',
				name: 'rateLimitNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Ads Report',
						value: 'adsReports',
						description: 'Performance of category and dynamic banners',
					},
					{
						name: 'Link',
						value: 'links',
						description: 'Convert Coupang URLs into tracked partner links',
					},
					{
						name: 'Product',
						value: 'products',
						description: 'Browse and search Coupang products',
					},
					{
						name: 'Report',
						value: 'reports',
						description: 'Clicks, orders, cancels and commission',
					},
				],
				default: 'products',
			},
			...ProductsOperations,
			...ProductsFields,
			...ReportsOperations,
			...ReportsFields,
			...AdsReportsOperations,
			...AdsReportsFields,
			...LinksOperations,
			...LinksFields,
			{
				displayName: 'Simplify',
				name: 'simple',
				type: 'boolean',
				description:
					'Whether to return a simplified version of the response instead of the raw data. Simplified output emits one item per record; raw output emits the whole rCode/rMessage/data envelope as a single item.',
				default: true,
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const simple = this.getNodeParameter('simple', i, true) as boolean;

				let records: IDataObject[];

				if (resource === 'products') {
					records = await handleProducts.call(this, operation, i, simple);
				} else if (resource === 'reports' || resource === 'adsReports') {
					records = await handleReports.call(
						this,
						resource,
						operation,
						i,
						simple,
					);
				} else {
					records = await handleLinks.call(this, i, simple);
				}

				returnData.push(
					...records.map((record) => ({
						json: record,
						pairedItem: { item: i },
					})),
				);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}

async function handleProducts(
	this: IExecuteFunctions,
	operation: string,
	itemIndex: number,
	simple: boolean,
): Promise<IDataObject[]> {
	const additionalOptions = this.getNodeParameter(
		'additionalOptions',
		itemIndex,
		{},
	) as { subId?: string; imageSize?: string };

	const qs: IDataObject = {};
	if (additionalOptions.subId) qs.subId = additionalOptions.subId;
	if (additionalOptions.imageSize) qs.imageSize = additionalOptions.imageSize;

	let endpoint: string;

	switch (operation) {
		case 'getBestProducts': {
			const categoryId = this.getNodeParameter(
				'categoryId',
				itemIndex,
			) as number;
			endpoint = `/products/bestcategories/${categoryId}`;
			qs.limit = this.getNodeParameter('limit', itemIndex, 20) as number;
			break;
		}
		case 'getGoldbox': {
			endpoint = '/products/goldbox';
			break;
		}
		case 'getCoupangPL': {
			endpoint = '/products/coupangPL';
			qs.limit = this.getNodeParameter('limit', itemIndex, 20) as number;
			break;
		}
		case 'getCoupangPLByBrand': {
			const brandId = this.getNodeParameter('brandId', itemIndex) as number;
			endpoint = `/products/coupangPL/${brandId}`;
			qs.limit = this.getNodeParameter('limit', itemIndex, 20) as number;
			break;
		}
		case 'searchProducts': {
			endpoint = '/products/search';
			qs.keyword = this.getNodeParameter('keyword', itemIndex) as string;
			qs.limit = this.getNodeParameter('searchLimit', itemIndex, 10) as number;
			qs.srpLinkOnly = this.getNodeParameter(
				'srpLinkOnly',
				itemIndex,
				false,
			) as boolean;
			break;
		}
		default: {
			endpoint = '/products/reco';
			const deviceId = this.getNodeParameter(
				'deviceId',
				itemIndex,
				'',
			) as string;
			if (deviceId) qs.deviceId = deviceId;
			break;
		}
	}

	const response = await coupangApiRequest.call(
		this,
		'GET',
		endpoint,
		qs,
		itemIndex,
	);

	return simple ? unwrapResponse(operation, response) : [response];
}

async function handleReports(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	itemIndex: number,
	simple: boolean,
): Promise<IDataObject[]> {
	const isAds = resource === 'adsReports';
	const maxSpanDays = isAds ? ADS_REPORTS_MAX_SPAN_DAYS : REPORTS_MAX_SPAN_DAYS;
	const minDate = isAds ? ADS_REPORTS_MIN_DATE : REPORTS_MIN_DATE;

	const dateRange = this.getNodeParameter(
		'dateRange',
		itemIndex,
		'last7',
	) as string;
	const preset = resolveDateRange(dateRange);

	const startDate =
		preset?.startDate ??
		toYyyyMmDd(
			this.getNode(),
			this.getNodeParameter('startDate', itemIndex) as string,
			'Start Date',
			itemIndex,
		);
	const endDate =
		preset?.endDate ??
		toYyyyMmDd(
			this.getNode(),
			this.getNodeParameter('endDate', itemIndex) as string,
			'End Date',
			itemIndex,
		);

	assertDateRange(
		this.getNode(),
		startDate,
		endDate,
		maxSpanDays,
		minDate,
		itemIndex,
	);

	const additionalOptions = this.getNodeParameter(
		'additionalOptions',
		itemIndex,
		{},
	) as { subId?: string; pageIntervalMs?: number };

	const qs: IDataObject = { startDate, endDate };
	if (additionalOptions.subId) qs.subId = additionalOptions.subId;

	const endpoint = REPORT_ENDPOINTS[operation];
	const returnAll = this.getNodeParameter(
		'returnAll',
		itemIndex,
		false,
	) as boolean;

	if (returnAll) {
		const records = await coupangApiRequestAllPages.call(
			this,
			endpoint,
			qs,
			itemIndex,
			additionalOptions.pageIntervalMs ?? 1000,
		);

		return simple ? records : [{ rCode: '0', rMessage: '', data: records }];
	}

	qs.page = this.getNodeParameter('page', itemIndex, 0) as number;

	const response = await coupangApiRequest.call(
		this,
		'GET',
		endpoint,
		qs,
		itemIndex,
	);

	return simple ? unwrapResponse(operation, response) : [response];
}

async function handleLinks(
	this: IExecuteFunctions,
	itemIndex: number,
	simple: boolean,
): Promise<IDataObject[]> {
	const coupangUrls = toUrlList(
		this.getNodeParameter('coupangUrls', itemIndex) as string | string[],
	);
	const subId = this.getNodeParameter('subId', itemIndex, '') as string;

	const response = await coupangApiRequest.call(
		this,
		'POST',
		'/deeplink',
		{},
		itemIndex,
		{ coupangUrls, ...(subId ? { subId } : {}) },
	);

	return simple ? unwrapResponse('createDeeplink', response) : [response];
}
