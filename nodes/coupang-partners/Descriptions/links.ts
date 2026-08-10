import { INodeProperties } from 'n8n-workflow';

export const LinksOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Create Deeplink',
				value: 'createDeeplink',
				description:
					'Convert Coupang product URLs into tracked partner short links',
				action: 'Create deeplink',
			},
		],
		default: 'createDeeplink',
		displayOptions: {
			show: {
				resource: ['links'],
			},
		},
	},
];

export const LinksFields: INodeProperties[] = [
	{
		displayName: 'Coupang URLs',
		name: 'coupangUrls',
		type: 'string',
		typeOptions: { multipleValues: true, multipleValueButtonText: 'Add URL' },
		description:
			'Coupang product URLs to convert. Pass an expression returning an array to convert many at once.',
		placeholder: 'https://www.coupang.com/vp/products/184614775',
		default: [],
		required: true,
		displayOptions: {
			show: {
				resource: ['links'],
				operation: ['createDeeplink'],
			},
		},
	},
	{
		displayName: 'Sub ID',
		name: 'subId',
		type: 'string',
		description:
			'Channel ID registered in Coupang Partners. Links generated without a registered Sub ID are excluded from commission settlement.',
		placeholder: 'e.g. my-blog',
		default: '',
		displayOptions: {
			show: {
				resource: ['links'],
				operation: ['createDeeplink'],
			},
		},
	},
];
