import { describe, it, expect, beforeEach } from 'vitest';
import {
  getApprovals,
  addApprovalItems,
  approveApprovalItem,
  rejectApprovalItem,
  simulateSendApprovalItem,
  resetApprovals,
} from '../approvalService';
import { getAuditEvents } from '../auditService';

describe('Approval Service State Machine', () => {
  beforeEach(() => {
    resetApprovals();
  });

  const createPendingApproval = () => addApprovalItems([{
    type: 'customer_email',
    title: 'Follow up: invoice test-1',
    rationale: 'Invoice is overdue.',
    recipientName: 'Test Customer',
    recipientEmail: '',
    referenceRecord: 'invoice test-1',
    amount: 100,
    draftSubject: 'Payment follow-up',
    draftBody: 'Please confirm the payment status.',
  }])[0];

  it('starts with an empty approval queue', () => {
    const items = getApprovals();
    expect(items).toEqual([]);
  });

  it('prevents simulated send when item is still pending approval', () => {
    const pendingItem = createPendingApproval();
    const result = simulateSendApprovalItem(pendingItem.id);
    
    expect(result.success).toBe(false);
    expect(result.error).toContain('Explicit human approval is required first');
  });

  it('allows simulation only after explicit approval', () => {
    const itemId = createPendingApproval().id;

    // Step 1: Explicit human approval
    const approved = approveApprovalItem(itemId, 'Owner');
    expect(approved?.status).toBe('approved');

    // Step 2: Now simulation must succeed
    const simResult = simulateSendApprovalItem(itemId, 'Owner');
    expect(simResult.success).toBe(true);
    expect(simResult.item?.status).toBe('simulated_sent');
  });

  it('records rejection and stores the rejection notes', () => {
    const itemId = createPendingApproval().id;

    const rejected = rejectApprovalItem(itemId, 'Customer requested 5-day grace period on phone call', 'Owner');
    expect(rejected?.status).toBe('rejected');
    expect(rejected?.notes).toBe('Customer requested 5-day grace period on phone call');
  });

  it('queues multiple draft items into approvals and creates audit entries', () => {
    const initialCount = getApprovals().length;
    const newItems = addApprovalItems([
      {
        type: 'customer_email',
        title: 'Follow up: invoice test-2',
        rationale: 'Overdue balance',
        recipientName: 'Test Customer',
        recipientEmail: '',
        referenceRecord: 'invoice test-2',
        amount: 100,
        draftSubject: 'Payment follow-up',
        draftBody: 'Please clear balance.',
      },
    ]);

    expect(newItems.length).toBe(1);
    expect(getApprovals().length).toBe(initialCount + 1);

    const auditEvents = getAuditEvents();
    const latestEvent = auditEvents[0];
    expect(latestEvent.category).toBe('approval');
  });
});
