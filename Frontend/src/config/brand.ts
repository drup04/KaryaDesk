export interface BrandConfig {
  productName: string;
  tagline: string;
  companyName: string;
  location: string;
  industry: string;
  currencySymbol: string;
  currencyCode: string;
  defaultGstRate: number;
  demoLabel: string;
  reportingPeriod: {
    current: string;
    previous: string;
    asOfDate: string;
  };
}

export const BRAND_CONFIG: BrandConfig = {
  productName: 'KaryaDesk',
  tagline: 'Agentic Operations & Verified Ledger Intelligence',
  companyName: 'Your Workspace',
  location: 'Business address not configured',
  industry: 'Business operations',
  currencySymbol: '₹',
  currencyCode: 'INR',
  defaultGstRate: 18,
  demoLabel: 'Workspace storage • Live',
  reportingPeriod: {
    current: 'Current period',
    previous: 'Previous period',
    asOfDate: '',
  },
};
