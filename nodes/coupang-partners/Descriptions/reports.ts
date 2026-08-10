import { INodeProperties } from 'n8n-workflow';
import { buildReportFields } from './reportFields';

/** Coupang rejects a window wider than 30 days and holds no data before this date. */
export const REPORTS_MAX_SPAN_DAYS = 30;
export const REPORTS_MIN_DATE = '20181101';

export const ReportsOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Get Cancels Report',
				value: 'getCancels',
				description: 'Get cancelled orders per day',
				action: 'Get cancels report',
			},
			{
				name: 'Get Clicks Report',
				value: 'getClicks',
				description: 'Get click counts per day',
				action: 'Get clicks report',
			},
			{
				name: 'Get Commission Report',
				value: 'getCommission',
				description: 'Get earned commission per day',
				action: 'Get commission report',
			},
			{
				name: 'Get Orders Report',
				value: 'getOrders',
				description: 'Get orders per day with product and commission detail',
				action: 'Get orders report',
			},
		],
		default: 'getClicks',
		displayOptions: {
			show: {
				resource: ['reports'],
			},
		},
	},
];

export const ReportsFields: INodeProperties[] = buildReportFields({
	resource: 'reports',
	maxSpanDays: REPORTS_MAX_SPAN_DAYS,
	minDate: REPORTS_MIN_DATE,
});
