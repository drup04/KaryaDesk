import {
  TaskRun,
  TaskStep,
  TaskSummary,
  EvidenceRecord,
  ProposedAction,
  FollowupDraftItem,
} from '../types/business';
import {
  getCustomerById,
  getCustomers,
  getExpenses,
  getInvoices,
  getOverdueInvoices,
  getProducts,
} from './businessData';
import {
  calculateFinancialPeriodSummary,
  calculatePercentageChange,
  calculateReceivablesAging,
} from './financeCalculations';
import { logAuditEvent } from './auditService';

export type DemoIntent =
  | 'profit_analysis'
  | 'overdue_receivables'
  | 'followup_drafts'
  | 'quotation'
  | 'unknown';

export interface IntentMatch {
  intent: DemoIntent;
  confidence: number;
  matchedKeywords: string[];
}

export function detectIntent(query: string): IntentMatch {
  const q = query.toLowerCase().trim();

  // Profit analysis keywords
  if (
    q.includes('profit') ||
    q.includes('fall') ||
    q.includes('drop') ||
    q.includes('margin') ||
    q.includes('why did our profit') ||
    q.includes('decrease')
  ) {
    return {
      intent: 'profit_analysis',
      confidence: 0.95,
      matchedKeywords: ['profit', 'fall/drop', 'margin'],
    };
  }

  // Overdue receivables keywords
  if (
    q.includes('overdue') ||
    q.includes('receivable') ||
    q.includes('owes us') ||
    q.includes('unpaid') ||
    q.includes('pending payment')
  ) {
    return {
      intent: 'overdue_receivables',
      confidence: 0.95,
      matchedKeywords: ['overdue', 'receivables'],
    };
  }

  // Follow-up drafts keywords
  if (
    q.includes('draft') ||
    q.includes('email') ||
    q.includes('remind') ||
    q.includes('follow-up') ||
    q.includes('followup')
  ) {
    return {
      intent: 'followup_drafts',
      confidence: 0.95,
      matchedKeywords: ['draft', 'follow-up', 'remind'],
    };
  }

  // Quotation keywords
  if (
    q.includes('quote') ||
    q.includes('quotation') ||
    q.includes('estimate') ||
    q.includes('pricing sheet')
  ) {
    return {
      intent: 'quotation',
      confidence: 0.95,
      matchedKeywords: ['quote', 'quotation'],
    };
  }

  return {
    intent: 'unknown',
    confidence: 0.0,
    matchedKeywords: [],
  };
}

export function generateProfitAnalysisTaskRun(prompt: string): TaskRun {
  const invoices = getInvoices();
  const expenses = getExpenses();
  const overdueInvoices = getOverdueInvoices();
  const customers = getCustomers();
  const products = getProducts();

  const currentSummary = calculateFinancialPeriodSummary(invoices, expenses, 'current', 'Current period');
  const previousSummary = calculateFinancialPeriodSummary(invoices, expenses, 'previous', 'Previous period');

  const profitChange = calculatePercentageChange(
    currentSummary.operatingProfit,
    previousSummary.operatingProfit
  );

  const rawMaterialChange = calculatePercentageChange(
    currentSummary.rawMaterials,
    previousSummary.rawMaterials
  );

  const aging = calculateReceivablesAging(invoices);

  const evidenceRecords: EvidenceRecord[] = [
    ...invoices.map((invoice) => ({
      id: `invoice-${invoice.id}`,
      type: 'invoice' as const,
      referenceNumber: invoice.invoiceNumber,
      date: invoice.invoiceDate,
      entityName: invoice.customerName,
      amount: invoice.balanceDue,
      note: `${invoice.status}; balance due ${invoice.balanceDue.toLocaleString('en-IN')}.`,
    })),
    ...expenses.map((expense) => ({
      id: `expense-${expense.id}`,
      type: 'expense' as const,
      referenceNumber: expense.expenseNumber,
      date: expense.date,
      entityName: expense.vendorName,
      amount: expense.amount,
      note: expense.description,
    })),
  ];

  const drafts: FollowupDraftItem[] = overdueInvoices.map((invoice) => {
    const customer = getCustomerById(invoice.customerId);
    const contactPerson = customer?.contactPerson || 'Accounts contact';
    return {
      id: `draft-${invoice.id}`,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      contactPerson,
      email: customer?.email || '',
      amountOverdue: invoice.balanceDue,
      daysOverdue: invoice.daysOverdue,
      subject: `Payment follow-up: Invoice ${invoice.invoiceNumber}`,
      bodyText: `Dear ${contactPerson},\n\nWe are following up on invoice ${invoice.invoiceNumber} for ₹${invoice.balanceDue.toLocaleString('en-IN')}, due on ${invoice.dueDate}. Please let us know the payment status.\n\nRegards,\nAccounts Team`,
    };
  });

  const proposedAction: ProposedAction | undefined = drafts.length > 0 ? {
    id: `prop-act-${Date.now()}`,
    type: 'draft_followup_emails',
    title: 'Draft overdue payment follow-ups',
    reason: `${drafts.length} overdue invoice(s) total ₹${aging.totalOverdue.toLocaleString('en-IN')}.`,
    impactedCount: drafts.length,
    totalAmount: aging.totalOverdue,
    drafts,
    status: 'proposed',
  } : undefined;

  const steps: TaskStep[] = [
    {
      id: 's-1',
      title: 'Sales Invoices Inspected',
      description: 'Read invoice records for the current and previous periods.',
      status: 'completed',
      recordsCount: invoices.length,
    },
    {
      id: 's-2',
      title: 'Expense Ledger & Supplier Costs Reconciled',
      description: 'Read expense records and grouped them by category.',
      status: 'completed',
      recordsCount: expenses.length,
    },
    {
      id: 's-3',
      title: 'Margins & Profit Recalculated',
      description: 'Calculated revenue, expenses, profit, and available product margins.',
      status: 'completed',
      recordsCount: products.length,
    },
    {
      id: 's-4',
      title: 'Overdue Receivables Aging Checked',
      description: `${overdueInvoices.length} invoice(s) are overdue.`,
      status: 'completed',
      recordsCount: overdueInvoices.length,
    },
    {
      id: 's-5',
      title: 'Deterministic Verification Complete',
      description: 'Completed calculations from the available workspace records.',
      status: 'completed',
    },
  ];

  const summary: TaskSummary = {
    currentProfit: currentSummary.operatingProfit,
    previousProfit: previousSummary.operatingProfit,
    profitChangePercent: profitChange,
    previousRawMaterials: previousSummary.rawMaterials,
    rawMaterialChangePercent: rawMaterialChange,
    productMargins: products.map((product) => ({
      productId: product.id,
      productName: product.name,
      previousMarginPercent: product.previousMarginPercent,
      currentMarginPercent: product.currentMarginPercent,
      changePercentagePoints: Math.round(
        (product.currentMarginPercent - product.previousMarginPercent) * 10,
      ) / 10,
    })),
    overdueAmount: aging.totalOverdue,
    explanation: `Current period revenue is ₹${currentSummary.revenue.toLocaleString('en-IN')} and operating profit is ₹${currentSummary.operatingProfit.toLocaleString('en-IN')}, compared with previous period revenue of ₹${previousSummary.revenue.toLocaleString('en-IN')} and operating profit of ₹${previousSummary.operatingProfit.toLocaleString('en-IN')}. The workspace contains ${invoices.length} invoice(s), ${expenses.length} expense(s), and ${customers.length} customer(s).`,
    evidenceRecords,
  };

  logAuditEvent(
    'AI Operations Assistant',
    'Task Executed: Profit Drop Analysis',
    'TASK-PROFIT-ANALYSIS',
    'task',
    'success',
    `Calculated current and previous period results using ${invoices.length} invoice(s) and ${expenses.length} expense(s).`
  );

  return {
    id: `task-${Date.now()}`,
    prompt,
    createdAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
    status: 'completed',
    steps,
    summary,
    ...(proposedAction ? { proposedAction } : {}),
  };
}
