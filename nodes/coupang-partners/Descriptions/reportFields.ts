import { INodeProperties } from 'n8n-workflow';

interface ReportFieldOptions {
	/** Resource these fields belong to. */
	resource: string;
	/** Longest window the API accepts, in days. */
	maxSpanDays: number;
	/** Earliest date the API holds data for, as yyyyMMdd. */
	minDate: string;
}

/**
 * Reports and Ads Reports take the same four query parameters and differ only in
 * their date limits, so the fields are built once and parameterised.
 */
export function buildReportFields({
	resource,
	maxSpanDays,
	minDate,
}: ReportFieldOptions): INodeProperties[] {
	const show = { resource: [resource] };

	// Every preset is a fixed-length window, so none can breach maxSpanDays.
	// Calendar-month presets are omitted for the same reason - a 31-day month would.
	const presets = [
		{ name: 'Custom', value: 'custom', description: 'Pick the dates yourself' },
		{
			name: 'Last 7 Days',
			value: 'last7',
			description: 'Today and the 6 days before it',
		},
		{
			name: 'Last 14 Days',
			value: 'last14',
			description: 'Today and the 13 days before it',
		},
		...(maxSpanDays >= 30
			? [
					{
						name: 'Last 30 Days',
						value: 'last30',
						description: 'Today and the 29 days before it',
					},
				]
			: []),
		{ name: 'Today', value: 'today', description: 'Today only' },
		{ name: 'Yesterday', value: 'yesterday', description: 'Yesterday only' },
	];

	return [
		{
			displayName: 'Date Range',
			name: 'dateRange',
			type: 'options',
			description: `Period to report on. Coupang allows at most ${maxSpanDays} days per request.`,
			options: presets,
			default: 'last7',
			displayOptions: { show },
		},
		{
			displayName: 'Start Date',
			name: 'startDate',
			type: 'dateTime',
			description: `First day to include. Data starts at ${minDate}.`,
			default: '',
			required: true,
			displayOptions: {
				show: { ...show, dateRange: ['custom'] },
			},
		},
		{
			displayName: 'End Date',
			name: 'endDate',
			type: 'dateTime',
			description: `Last day to include, at most ${maxSpanDays} days after the start date`,
			default: '',
			required: true,
			displayOptions: {
				show: { ...show, dateRange: ['custom'] },
			},
		},
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			description:
				'Whether to fetch every page of results. Each page holds up to 1000 records and costs one API call, so a wide range can burn through the rate limit.',
			default: false,
			displayOptions: { show },
		},
		{
			displayName: 'Page',
			name: 'page',
			type: 'number',
			description: 'Which page of up to 1000 records to fetch, starting at 0',
			typeOptions: { minValue: 0 },
			default: 0,
			displayOptions: {
				show: { ...show, returnAll: [false] },
			},
		},
		{
			displayName: 'Options',
			name: 'additionalOptions',
			type: 'collection',
			placeholder: 'Add option',
			default: {},
			displayOptions: { show },
			options: [
				{
					displayName: 'Page Interval (Ms)',
					name: 'pageIntervalMs',
					type: 'number',
					description:
						'How long to wait between pages when Return All is on. Lower values risk the rate limit.',
					typeOptions: { minValue: 0 },
					default: 1000,
				},
				{
					displayName: 'Sub ID',
					name: 'subId',
					type: 'string',
					description:
						'Only report on this channel ID. Leave empty for all channels.',
					placeholder: 'e.g. my-blog',
					default: '',
				},
			],
		},
	];
}
