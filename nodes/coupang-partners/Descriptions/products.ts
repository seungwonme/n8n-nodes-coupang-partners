import { INodeProperties } from 'n8n-workflow';

export const ProductsOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Get Best Products by Category',
				value: 'getBestProducts',
				description: 'Get the best selling products in one category',
				action: 'Get best products by category',
			},
			{
				name: 'Get Goldbox Products',
				value: 'getGoldbox',
				description: "Get today's Goldbox deals (refreshed daily at 07:30 KST)",
				action: 'Get goldbox products',
			},
			{
				name: 'Get Coupang PL Products',
				value: 'getCoupangPL',
				description: 'Get Coupang Private Label products across all brands',
				action: 'Get coupang PL products',
			},
			{
				name: 'Get Coupang PL Products by Brand',
				value: 'getCoupangPLByBrand',
				description: 'Get Coupang Private Label products for one brand',
				action: 'Get coupang PL products by brand',
			},
			{
				name: 'Search Products',
				value: 'searchProducts',
				description:
					'Search Coupang by keyword. Limited to 50 calls per minute and 10 results per call.',
				action: 'Search products',
			},
			{
				name: 'Get Recommended Products',
				value: 'getRecommended',
				description:
					'Get a personalised recommendation for a mobile advertising ID',
				action: 'Get recommended products',
			},
		],
		default: 'getBestProducts',
		displayOptions: {
			show: {
				resource: ['products'],
			},
		},
	},
];

export const ProductsFields: INodeProperties[] = [
	{
		displayName: 'Category',
		name: 'categoryId',
		type: 'options',
		description: 'Category to pull the best selling products from',
		options: [
			{ name: '가전디지털', value: 1016 },
			{ name: '국내여행', value: 1025 },
			{ name: '남성패션', value: 1002 },
			{ name: '도서/음반/DVD', value: 1019 },
			{ name: '문구/오피스', value: 1021 },
			{ name: '반려동물용품', value: 1029 },
			{ name: '뷰티', value: 1010 },
			{ name: '생활용품', value: 1014 },
			{ name: '스포츠/레저', value: 1017 },
			{ name: '식품', value: 1012 },
			{ name: '여성패션', value: 1001 },
			{ name: '완구/취미', value: 1020 },
			{ name: '유아동패션', value: 1030 },
			{ name: '자동차용품', value: 1018 },
			{ name: '주방용품', value: 1013 },
			{ name: '출산/유아동', value: 1011 },
			{ name: '해외여행', value: 1026 },
			{ name: '헬스/건강식품', value: 1024 },
			{ name: '홈인테리어', value: 1015 },
		],
		default: 1001,
		required: true,
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['getBestProducts'],
			},
		},
	},
	{
		displayName: 'Brand',
		name: 'brandId',
		type: 'options',
		description: 'Coupang Private Label brand to pull products from',
		options: [
			{ name: 'Gomgom', value: 1003 },
			{ name: '곰곰', value: 1006 },
			{ name: '꼬리별', value: 1007 },
			{ name: '베이스알파에센셜', value: 1008 },
			{ name: '비지엔젤', value: 1011 },
			{ name: '비타할로', value: 1010 },
			{ name: '줌', value: 1004 },
			{ name: '코멧', value: 1002 },
			{ name: '탐사', value: 1001 },
		],
		default: 1001,
		required: true,
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['getCoupangPLByBrand'],
			},
		},
	},
	{
		displayName: 'Keyword',
		name: 'keyword',
		type: 'string',
		description: 'What to search Coupang for',
		placeholder: 'e.g. 노트북',
		default: '',
		required: true,
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['searchProducts'],
			},
		},
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		description: 'Max number of results to return',
		typeOptions: {
			minValue: 1,
			maxValue: 100,
		},
		default: 20,
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['getBestProducts', 'getCoupangPL', 'getCoupangPLByBrand'],
			},
		},
	},
	{
		displayName: 'Limit',
		name: 'searchLimit',
		type: 'number',
		description: 'Max number of results to return. Coupang caps search at 10.',
		typeOptions: {
			minValue: 1,
			maxValue: 10,
		},
		default: 10,
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['searchProducts'],
			},
		},
	},
	{
		displayName: 'Search Page Link Only',
		name: 'srpLinkOnly',
		type: 'boolean',
		description:
			'Whether to return only the tracked search result page link instead of individual products',
		default: false,
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['searchProducts'],
			},
		},
	},
	{
		displayName: 'Device ID',
		name: 'deviceId',
		type: 'string',
		description:
			'Mobile advertising ID (ADID, GAID or IDFA) to personalise the recommendation for. Leave empty for a generic recommendation.',
		placeholder: 'e.g. 38400000-8cf0-11bd-b23e-10b96e40000d',
		default: '',
		displayOptions: {
			show: {
				resource: ['products'],
				operation: ['getRecommended'],
			},
		},
	},
	{
		displayName: 'Options',
		name: 'additionalOptions',
		type: 'collection',
		placeholder: 'Add option',
		default: {},
		displayOptions: {
			show: {
				resource: ['products'],
			},
		},
		options: [
			{
				displayName: 'Image Size',
				name: 'imageSize',
				type: 'string',
				description:
					'Product image size as {width}x{height}. Coupang returns its default size when empty.',
				placeholder: 'e.g. 512x512',
				default: '',
			},
			{
				displayName: 'Sub ID',
				name: 'subId',
				type: 'string',
				description:
					'Channel ID registered in Coupang Partners. Clicks on links generated without a registered Sub ID are excluded from commission settlement.',
				placeholder: 'e.g. my-blog',
				default: '',
			},
		],
	},
];
