import { describe, expect, it } from 'vitest';
import { generateProfitAnalysisTaskRun } from '../demoTaskRouter';
import { getAuditEvents } from '../auditService';
import { getApprovals } from '../approvalService';
import {
  getCustomers,
  getExpenses,
  getInvoices,
  getProducts,
  getQuotations,
} from '../businessData';

describe('Empty workspace defaults', () => {
  it('does not load sample records when browser storage is unavailable', () => {
    expect(getCustomers()).toEqual([]);
    expect(getProducts()).toEqual([]);
    expect(getInvoices()).toEqual([]);
    expect(getExpenses()).toEqual([]);
    expect(getQuotations()).toEqual([]);
    expect(getApprovals()).toEqual([]);
    expect(getAuditEvents()).toEqual([]);
  });

  it('builds financial analysis only from workspace records', () => {
    const run = generateProfitAnalysisTaskRun('Analyze profit');

    expect(run.summary?.evidenceRecords).toEqual([]);
    expect(run.summary?.productMargins).toEqual([]);
    expect(run.summary?.currentProfit).toBe(0);
    expect(run.proposedAction).toBeUndefined();
  });
});
