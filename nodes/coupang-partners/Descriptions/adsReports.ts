import { INodeProperties } from 'n8n-workflow';
import { buildReportFields } from './reportFields';

/** Ads reports are capped at a 14-day window and start later than the main reports. */
export const ADS_REPORTS_MAX_SPAN_DAYS = 14;
export const ADS_REPORTS_MIN_DATE = '20211025';

export const AdsReportsOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Get Ads Cancels Report',
				value: 'getAdsCancels',
				description: 'Get cancelled banner-driven orders per day',
				action: 'Get ads cancels report',
			},
			{
				name: 'Get Ads Commission Report',
				value: 'getAdsCommission',
				description: 'Get commission earned from banners per day',
				action: 'Get ads commission report',
			},
			{
				name: 'Get Ads eCPM Report',
				value: 'getAdsEcpm',
				description: 'Get effective cost per mille for banners per day',
				action: 'Get ads e CPM report',
			},
			{
				name: 'Get Ads Orders Report',
				value: 'getAdsOrders',
				description: 'Get banner-driven orders per day',
				action: 'Get ads orders report',
			},
			{
				name: 'Get Impression/Click Report',
				value: 'getImpressionClick',
				description:
					'Get banner requests, responses, impressions and clicks per hour',
				action: 'Get impression click report',
			},
		],
		default: 'getImpressionClick',
		displayOptions: {
			show: {
				resource: ['adsReports'],
			},
		},
	},
];

export const AdsReportsFields: INodeProperties[] = buildReportFields({
	resource: 'adsReports',
	maxSpanDays: ADS_REPORTS_MAX_SPAN_DAYS,
	minDate: ADS_REPORTS_MIN_DATE,
});
