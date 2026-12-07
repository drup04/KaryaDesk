import {
  Customer,
  Product,
  Invoice,
  Expense,
  Quotation,
  FinancialPeriodSummary,
} from '../types/business';
import {
  calculateFinancialPeriodSummary,
  calculateReceivablesAging,
  ReceivablesAging,
  calculatePercentageChange,
} from './financeCalculations';

const STORAGE_KEYS = {
  CUSTOMERS: 'karyadesk_customers',
  PRODUCTS: 'karyadesk_products',
  INVOICES: 'karyadesk_invoices',
  EXPENSES: 'karyadesk_expenses',
  QUOTATIONS: 'karyadesk_quotations',
};

let memoryCustomers: Customer[] | null = null;
let memoryProducts: Product[] | null = null;
let memoryInvoices: Invoice[] | null = null;
let memoryExpenses: Expense[] | null = null;
let memoryQuotations: Quotation[] | null = null;

function clearCachedWorkspace(): void {
  memoryCustomers = null;
  memoryProducts = null;
  memoryInvoices = null;
  memoryExpenses = null;
  memoryQuotations = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('karyadesk-workspace-reloaded', clearCachedWorkspace);
}

function isLocalStorageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined' && window.localStorage !== null;
  } catch {
    return false;
  }
}

function loadFromStorage<T>(key: string): T[] {
  if (isLocalStorageAvailable()) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw) as T[];
    } catch (e) {
      console.warn(`Could not read ${key} from storage:`, e);
    }
  }
  return [];
}

// Customers
export function getCustomers(): Customer[] {
  if (!memoryCustomers) {
    memoryCustomers = loadFromStorage(STORAGE_KEYS.CUSTOMERS);
  }
  return memoryCustomers;
}

export function getCustomerById(id: string): Customer | undefined {
  return getCustomers().find((c) => c.id === id);
}

// Products
export function getProducts(): Product[] {
  if (!memoryProducts) {
    memoryProducts = loadFromStorage(STORAGE_KEYS.PRODUCTS);
  }
  return memoryProducts;
}

export function getProductById(id: string): Product | undefined {
  return getProducts().find((p) => p.id === id);
}

// Invoices
export function getInvoices(): Invoice[] {
  if (!memoryInvoices) {
    memoryInvoices = loadFromStorage(STORAGE_KEYS.INVOICES);
  }
  return memoryInvoices;
}

export function getInvoiceById(id: string): Invoice | undefined {
  return getInvoices().find((inv) => inv.id === id);
}

export function getOverdueInvoices(): Invoice[] {
  return getInvoices().filter((inv) => inv.status === 'overdue' || inv.daysOverdue > 0);
}

// Expenses
export function getExpenses(): Expense[] {
  if (!memoryExpenses) {
    memoryExpenses = loadFromStorage(STORAGE_KEYS.EXPENSES);
  }
  return memoryExpenses;
}

// Quotations
export function getQuotations(): Quotation[] {
  if (!memoryQuotations) {
    memoryQuotations = loadFromStorage(STORAGE_KEYS.QUOTATIONS);
  }
  return memoryQuotations;
}

export function getQuotationById(id: string): Quotation | undefined {
  return getQuotations().find((q) => q.id === id);
}

// Business Overview data
export interface BusinessOverviewData {
  currentPeriod: FinancialPeriodSummary;
  previousPeriod: FinancialPeriodSummary;
  profitChangePercent: number;
  receivablesAging: ReceivablesAging;
}

export function getBusinessOverviewData(): BusinessOverviewData {
  const invoices = getInvoices();
  const expenses = getExpenses();

  const currentPeriod = calculateFinancialPeriodSummary(invoices, expenses, 'current', 'Current period');
  const previousPeriod = calculateFinancialPeriodSummary(invoices, expenses, 'previous', 'Previous period');
  const profitChangePercent = calculatePercentageChange(currentPeriod.operatingProfit, previousPeriod.operatingProfit);
  const receivablesAging = calculateReceivablesAging(invoices);

  return {
    currentPeriod,
    previousPeriod,
    profitChangePercent,
    receivablesAging,
  };
}

