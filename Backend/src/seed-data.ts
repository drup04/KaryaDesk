import {
  INITIAL_AUDIT_EVENTS,
  INITIAL_CUSTOMERS,
  INITIAL_EXPENSES,
  INITIAL_INVOICES,
  INITIAL_PRODUCTS,
  INITIAL_QUOTATIONS,
} from '../../Frontend/src/data/seedData.ts';
import { INITIAL_APPROVALS } from '../../Frontend/src/services/approvalService.ts';

export const initialState = {
  customers: INITIAL_CUSTOMERS,
  products: INITIAL_PRODUCTS,
  invoices: INITIAL_INVOICES,
  expenses: INITIAL_EXPENSES,
  quotations: INITIAL_QUOTATIONS,
  approvals: INITIAL_APPROVALS,
  auditEvents: INITIAL_AUDIT_EVENTS,
};
