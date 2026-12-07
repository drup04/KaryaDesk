import React, { useState, useEffect, useRef } from 'react';
import {
  TaskRun,
  EvidenceRecord,
} from '../types/business';
import {
  generateProfitAnalysisTaskRun,
  detectIntent,
} from '../services/demoTaskRouter';
import { addApprovalItems } from '../services/approvalService';
import { getExpenses, getInvoices, getOverdueInvoices } from '../services/businessData';
import { formatRupees, formatLakhs } from '../services/financeCalculations';
import { AppRoute } from '../components/layout/AppShell';
import { IconSearch, IconCheck, IconClose } from '../components/common/Icons';

interface AssistantViewProps {
  onNavigate: (route: AppRoute) => void;
  autoRunPrompt?: boolean;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: { label: string; route: AppRoute };
}

export const AssistantView: React.FC<AssistantViewProps> = ({
  onNavigate,
  autoRunPrompt = false,
}) => {
  const [inputText, setInputText] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [completedStepsCount, setCompletedStepsCount] = useState(0);
  const [currentTaskRun, setCurrentTaskRun] = useState<TaskRun | null>(null);
  const [selectedEvidence, setSelectedEvidence] = useState<EvidenceRecord | null>(null);
  const [unsupportedQuery, setUnsupportedQuery] = useState<string | null>(null);
  const [actionSuccessNotice, setActionSuccessNotice] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hi! Ask me about profit, overdue invoices, payment follow-ups, or quotations. I use records in this workspace.',
    },
  ]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const hasFinancialRecords = getInvoices().length > 0 || getExpenses().length > 0;
  const suggestedPrompts = [
    'Why did our profit fall this month?',
    'Show overdue customer invoices',
    'Draft follow-up emails for overdue accounts',
    'Prepare a new quotation',
  ];
  const plannedSteps = [
    { id: '1', title: 'Read invoice records', desc: 'Review current and previous period invoices.' },
    { id: '2', title: 'Read expense records', desc: 'Group workspace expenses by category.' },
    { id: '3', title: 'Calculate financial metrics', desc: 'Calculate revenue, expenses, and operating profit.' },
    { id: '4', title: 'Review overdue receivables', desc: 'Check invoices with overdue balances.' },
    { id: '5', title: 'Prepare results and evidence', desc: 'Show calculations and source records.' },
  ];

  const sendMessage = (promptToRun: string) => {
    if (!promptToRun.trim() || isRunning) return;
    setInputText('');
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: promptToRun,
    };
    setChatMessages((messages) => [...messages, userMessage]);
    setUnsupportedQuery(null);
    setActionSuccessNotice(null);
    setSelectedEvidence(null);
    const intentMatch = detectIntent(promptToRun);

    if (intentMatch.intent === 'unknown') {
      const response = 'I can help with profit and margins, overdue receivables, follow-up drafts, and quotations. Try one of those topics.';
      setUnsupportedQuery('This request is not supported yet. Try asking about profit, receivables, follow-up drafts, or quotations.');
      setChatMessages((messages) => [...messages, {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: response,
      }]);
      setCurrentTaskRun(null);
      return;
    }

    if (intentMatch.intent === 'profit_analysis' && !hasFinancialRecords) {
      setUnsupportedQuery('There are no invoice or expense records in this workspace to analyze yet.');
      setChatMessages((messages) => [...messages, {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: 'There are no invoice or expense records to analyze yet. Add workspace records, then ask again.',
      }]);
      setCurrentTaskRun(null);
      return;
    }

    if (intentMatch.intent === 'overdue_receivables') {
      const overdue = getOverdueInvoices();
      const total = overdue.reduce((sum, invoice) => sum + invoice.balanceDue, 0);
      setChatMessages((messages) => [...messages, {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: overdue.length
          ? `${overdue.length} invoice(s) are overdue, with ${formatRupees(total)} outstanding.`
          : 'There are no overdue invoices in this workspace.',
        action: { label: 'Open receivables', route: '/receivables' },
      }]);
      return;
    }

    if (intentMatch.intent === 'followup_drafts') {
      const overdue = getOverdueInvoices();
      setChatMessages((messages) => [...messages, {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: overdue.length
          ? `I found ${overdue.length} overdue invoice(s). Review the accounts and create follow-up drafts for human approval.`
          : 'There are no overdue invoices that need a follow-up draft.',
        action: { label: 'Review receivables', route: '/receivables' },
      }]);
      return;
    }

    if (intentMatch.intent === 'quotation') {
      setChatMessages((messages) => [...messages, {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: 'You can create and review a quotation in the Sales & Quotes register.',
        action: { label: 'Open quotations', route: '/sales/quotations' },
      }]);
      return;
    }

    // Profit analysis (The signature agent demo)
    setIsRunning(true);
    setCompletedStepsCount(0);
    setCurrentTaskRun(null);

    // Subtle stepped execution simulation
    const run = generateProfitAnalysisTaskRun(promptToRun);

    const stepInterval = setInterval(() => {
      setCompletedStepsCount((prev) => {
        if (prev < 5) {
          return prev + 1;
        } else {
          clearInterval(stepInterval);
          setIsRunning(false);
          setCurrentTaskRun(run);
          setChatMessages((messages) => [...messages, {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            text: run.summary?.explanation ?? 'Analysis complete. The detailed calculations and source records are shown below.',
          }]);
          return 5;
        }
      });
    }, 280);
  };

  useEffect(() => {
    if (autoRunPrompt) {
      sendMessage('Why did our profit fall this month?');
    }
  }, [autoRunPrompt]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatMessages]);

  const handleQueueDrafts = () => {
    if (!currentTaskRun?.proposedAction) return;

    const draftsToQueue = currentTaskRun.proposedAction.drafts.map((d) => ({
      type: 'customer_email' as const,
      title: `Payment Follow-up: Invoice ${d.invoiceNumber} (${d.daysOverdue} days overdue)`,
      rationale: `Invoice ${d.invoiceNumber} for ₹${d.amountOverdue.toLocaleString('en-IN')} is ${d.daysOverdue} days overdue from ${d.customerName}.`,
      recipientName: d.contactPerson,
      recipientEmail: d.email,
      referenceRecord: `${d.invoiceNumber} / ${d.customerName}`,
      amount: d.amountOverdue,
      draftSubject: d.subject,
      draftBody: d.bodyText,
    }));

    addApprovalItems(draftsToQueue);
    setActionSuccessNotice(`${draftsToQueue.length} email draft(s) added to Approvals Queue. Human review required before any simulation.`);

    setTimeout(() => {
      onNavigate('/approvals');
    }, 1200);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Task Input Section */}
      <div style={{
        backgroundColor: 'var(--surface)',
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--radius-sm)',
        padding: '20px',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <div>
            <span className="badge badge-evergreen" style={{ fontSize: '11px', marginBottom: '6px' }}>
              Deterministic Agentic Workspace
            </span>
            <h2 className="display-serif" style={{ fontSize: '20px', fontWeight: 600 }}>
              Natural Language Operations Assistant
            </h2>
          </div>
          <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
            Uses workspace records
          </span>
        </div>

        <p style={{ fontSize: '13px', color: 'var(--muted)', marginBottom: '16px' }}>
          Chat with your operations assistant. Answers use records stored in this workspace.
        </p>

        <div
          aria-live="polite"
          aria-busy={isRunning}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            maxHeight: '280px',
            overflowY: 'auto',
            padding: '12px',
            marginBottom: '12px',
            backgroundColor: 'var(--canvas)',
            border: '1px solid var(--hairline)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          {chatMessages.map((message) => (
            <div key={message.id} style={{
              alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '85%',
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: message.role === 'user' ? 'var(--evergreen-subtle)' : 'var(--surface)',
              border: '1px solid var(--hairline)',
              fontSize: '13px',
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
            }}>
              <div>{message.text}</div>
              {message.action && (
                <button type="button" className="btn-secondary" style={{ marginTop: '8px', fontSize: '11px' }}
                  onClick={() => {
                    if (message.action) onNavigate(message.action.route);
                  }}>
                  {message.action.label}
                </button>
              )}
            </div>
          ))}
          {isRunning && <div role="status" style={{ color: 'var(--muted)', fontSize: '12px' }}>Checking workspace records…</div>}
          <div ref={chatEndRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (inputText.trim() && !isRunning) sendMessage(inputText.trim());
          }}
          style={{ display: 'flex', gap: '10px' }}
        >
          <div style={{ position: 'relative', flex: 1 }}>
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Ask about profit, expenses, or receivables"
              className="input-text"
              style={{ paddingLeft: '32px', height: '40px', fontSize: '14px' }}
              disabled={isRunning}
            />
            <span style={{ position: 'absolute', left: '10px', top: '13px', color: 'var(--muted)' }}>
              <IconSearch size={15} />
            </span>
          </div>

          <button
            type="submit"
            className="btn-primary"
            style={{ height: '40px', padding: '0 20px', fontSize: '14px' }}
            disabled={isRunning || !inputText.trim()}
          >
            {isRunning ? 'Checking…' : 'Send'}
          </button>
        </form>

        {hasFinancialRecords ? <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Suggested requests:
          </span>
          {suggestedPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => {
                sendMessage(prompt);
              }}
              disabled={isRunning}
              className="btn-secondary"
              style={{ fontSize: '11px', padding: '3px 8px' }}
            >
              {prompt}
            </button>
          ))}
        </div> : (
          <div className="empty-state" style={{ marginTop: '12px' }} role="status">
            Add invoices or expenses to run a financial analysis.
          </div>
        )}
      </div>

      {/* Unsupported Query Warning */}
      {unsupportedQuery && (
        <div style={{
          backgroundColor: 'var(--ochre-subtle)',
          border: '1px solid #ECDAB8',
          borderRadius: 'var(--radius-sm)',
          padding: '16px 20px',
        }}>
          <h4 style={{ color: 'var(--ochre-ink)', fontSize: '14px', fontWeight: 600, marginBottom: '6px' }}>
            Unable to run this request
          </h4>
          <p style={{ fontSize: '13px', color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            {unsupportedQuery}
          </p>
          <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '6px' }}>
            Add relevant workspace records or choose a supported operation.
          </p>
        </div>
      )}

      {/* Success Notification */}
      {actionSuccessNotice && (
        <div style={{
          backgroundColor: 'var(--evergreen-subtle)',
          border: '1px solid #BCD3C5',
          borderRadius: 'var(--radius-sm)',
          padding: '12px 16px',
          color: 'var(--evergreen-ink)',
          fontSize: '13px',
          fontWeight: 500,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}>
          <IconCheck size={16} />
          <span>{actionSuccessNotice}</span>
        </div>
      )}

      {/* Execution Plan & Steps Sequence */}
      {(isRunning || currentTaskRun) && (
        <div style={{
          backgroundColor: 'var(--surface)',
          border: '1px solid var(--hairline)',
          borderRadius: 'var(--radius-sm)',
          padding: '18px 20px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h3 style={{ fontSize: '13px', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--muted)' }}>
              Deterministic Execution Plan • 5 Verification Stages
            </h3>
            {isRunning && (
              <span className="badge badge-ochre" style={{ fontSize: '11px' }}>
                Executing step {completedStepsCount + 1} of 5...
              </span>
            )}
            {!isRunning && (
              <span className="badge badge-evergreen" style={{ fontSize: '11px' }}>
                Verified via Pure Calculation Functions
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {(currentTaskRun?.steps.map((step) => ({
              id: step.id,
              title: step.title,
              desc: step.description,
            })) ?? plannedSteps).map((step, idx) => {
              const isDone = !isRunning || completedStepsCount > idx;
              const isCurrent = isRunning && completedStepsCount === idx;

              return (
                <div
                  key={step.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '8px 12px',
                    backgroundColor: isCurrent ? 'var(--ochre-subtle)' : isDone ? 'var(--canvas)' : 'transparent',
                    border: '1px solid',
                    borderColor: isCurrent ? '#ECDAB8' : isDone ? 'var(--hairline)' : 'transparent',
                    borderRadius: 'var(--radius-sm)',
                    opacity: isDone || isCurrent ? 1 : 0.4,
                  }}
                >
                  <span style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '50%',
                    backgroundColor: isDone ? 'var(--evergreen)' : isCurrent ? 'var(--ochre)' : 'var(--hairline)',
                    color: '#FFFFFF',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '11px',
                    fontWeight: 600,
                  }}>
                    {isDone ? '✓' : idx + 1}
                  </span>

                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                      {step.title}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--muted)' }}>{step.desc}</div>
                  </div>

                  {isCurrent && (
                    <div style={{ width: '80px' }}>
                      <div className="skeleton-line" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Task Findings & Result Display */}
      {currentTaskRun?.summary && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Headline Variance Summary Strip */}
          <div className="metric-strip">
            <div className="metric-cell">
              <div className="metric-label">Current Operating Profit</div>
              <div className="metric-value">{formatLakhs(currentTaskRun.summary.currentProfit, 2)}</div>
              <div className="metric-subtext">
                <span>{formatRupees(currentTaskRun.summary.currentProfit)}</span>
                <span style={{ color: 'var(--muted)' }}>• Current period</span>
              </div>
            </div>

            <div className="metric-cell">
              <div className="metric-label">Operating Profit Change</div>
              <div className="metric-value" style={{ color: 'var(--terracotta)' }}>
                {currentTaskRun.summary.previousProfit === 0
                  ? currentTaskRun.summary.currentProfit === 0 ? '—' : 'New'
                  : `${currentTaskRun.summary.profitChangePercent}%`}
              </div>
              <div className="metric-subtext">
                <span>Prior: {formatLakhs(currentTaskRun.summary.previousProfit, 2)}</span>
                <span style={{ color: 'var(--muted)', fontWeight: 600 }}>
                  ({formatRupees(currentTaskRun.summary.currentProfit - currentTaskRun.summary.previousProfit)})
                </span>
              </div>
            </div>

            <div className="metric-cell">
              <div className="metric-label">Raw Materials Change</div>
              <div className="metric-value" style={{ color: 'var(--terracotta)' }}>
                {currentTaskRun.summary.previousRawMaterials === 0
                  ? currentTaskRun.summary.rawMaterialChangePercent === 0 ? '—' : 'New'
                  : `${currentTaskRun.summary.rawMaterialChangePercent > 0 ? '+' : ''}${currentTaskRun.summary.rawMaterialChangePercent}%`}
              </div>
              <div className="metric-subtext">
                <span>Compared with the previous period</span>
              </div>
            </div>

            <div className="metric-cell">
              <div className="metric-label">Overdue Receivables</div>
              <div className="metric-value" style={{ color: 'var(--terracotta)' }}>
                {formatLakhs(currentTaskRun.summary.overdueAmount)}
              </div>
              <div className="metric-subtext">
                <span style={{ color: 'var(--terracotta)', fontWeight: 600 }}>
                  {currentTaskRun.proposedAction?.impactedCount ?? 0} invoices overdue
                </span>
              </div>
            </div>
          </div>

          {/* Plain Language Explanation */}
          <div style={{
            backgroundColor: 'var(--surface)',
            border: '1px solid var(--hairline)',
            borderRadius: 'var(--radius-sm)',
            padding: '20px',
          }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '8px' }}>
              Operating Performance Analysis
            </h3>
            <p style={{ fontSize: '14px', lineHeight: 1.6, color: 'var(--ink)' }}>
              {currentTaskRun.summary.explanation}
            </p>

            {/* Product Margins Comparison Table */}
            <div style={{ marginTop: '16px' }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Product Margins
              </div>
              <div className="data-table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Previous margin</th>
                      <th className="num">Current margin</th>
                      <th className="num">Change</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentTaskRun.summary.productMargins.map((pm) => (
                      <tr key={pm.productId}>
                        <td style={{ fontWeight: 600 }}>{pm.productName}</td>
                        <td className="num">{pm.previousMarginPercent}%</td>
                        <td className="num" style={{ fontWeight: 600 }}>{pm.currentMarginPercent}%</td>
                        <td className="num" style={{ color: 'var(--terracotta)', fontWeight: 600 }}>
                          {pm.changePercentagePoints} pp
                        </td>
                        <td style={{ fontSize: '12px', color: 'var(--muted)' }}>Workspace product record</td>
                      </tr>
                    ))}
                    {currentTaskRun.summary.productMargins.length === 0 && (
                      <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>No product margin records available.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Sourced Evidence Section */}
          <div style={{
            backgroundColor: 'var(--surface)',
            border: '1px solid var(--hairline)',
            borderRadius: 'var(--radius-sm)',
            padding: '20px',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 600 }}>
                  Sourced Business Evidence (Verified Records)
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--muted)' }}>
                  Select a row to inspect its workspace record.
                </p>
              </div>
              <span className="badge badge-neutral" style={{ fontSize: '11px' }}>
                {currentTaskRun.summary.evidenceRecords.length} Verified Sources
              </span>
            </div>

            <div className="data-table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Record ID</th>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Entity</th>
                    <th className="num">Amount</th>
                    <th>Verified Finding</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {currentTaskRun.summary.evidenceRecords.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() => setSelectedEvidence(ev)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ fontWeight: 600, color: 'var(--evergreen-ink)' }}>{ev.referenceNumber}</td>
                      <td>{ev.date}</td>
                      <td>
                        <span className={`badge ${ev.type === 'expense' ? 'badge-terracotta' : 'badge-ochre'}`} style={{ fontSize: '10px' }}>
                          {ev.type}
                        </span>
                      </td>
                      <td style={{ fontWeight: 500 }}>{ev.entityName}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatRupees(ev.amount)}</td>
                      <td style={{ fontSize: '12px', color: 'var(--muted)' }}>{ev.note}</td>
                      <td>
                        <button className="btn-secondary" style={{ fontSize: '11px', padding: '2px 8px' }}>
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Proposed Next Action & Human Approval Gate */}
          {currentTaskRun.proposedAction && (
            <div style={{
              backgroundColor: 'var(--surface)',
              border: '1px solid var(--evergreen)',
              borderRadius: 'var(--radius-sm)',
              padding: '20px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <span className="badge badge-ochre" style={{ marginBottom: '6px' }}>
                    Human Approval Required
                  </span>
                  <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--ink)' }}>
                    {currentTaskRun.proposedAction.title}
                  </h3>
                  <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '4px', maxWidth: '750px' }}>
                    {currentTaskRun.proposedAction.reason}
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    onClick={handleQueueDrafts}
                    className="btn-primary"
                    style={{ padding: '8px 16px', fontSize: '13px' }}
                  >
                    Draft {currentTaskRun.proposedAction.drafts.length} Follow-up Email(s) & Open Review &rarr;
                  </button>
                </div>
              </div>

              {/* Preview of the 3 accounts */}
              <div style={{
                marginTop: '16px',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                gap: '12px',
              }}>
                {currentTaskRun.proposedAction.drafts.map((d) => (
                  <div
                    key={d.id}
                    style={{
                      padding: '12px',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--hairline)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 600 }}>{d.customerName}</span>
                      <span style={{ color: 'var(--terracotta)', fontWeight: 700 }}>{formatRupees(d.amountOverdue)}</span>
                    </div>
                    <div style={{ color: 'var(--muted)', marginTop: '2px' }}>
                      {d.invoiceNumber} • {d.daysOverdue} days overdue
                    </div>
                    <div style={{ color: 'var(--ink-secondary)', marginTop: '6px', fontSize: '11px' }}>
                      Contact: {d.email ? `${d.contactPerson} (${d.email})` : d.contactPerson}
                    </div>
                  </div>
                ))}
              </div>

              <div style={{
                marginTop: '12px',
                fontSize: '11px',
                color: 'var(--muted)',
                fontStyle: 'italic',
              }}>
                Safety Gate: No emails are transmitted automatically. Drafts are sent to your Human Approvals queue where you can edit, approve, or reject each draft.
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sourced Evidence Detail Drawer */}
      {selectedEvidence && (
        <div className="drawer-panel" role="dialog" aria-labelledby="evidence-detail-title">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--hairline)' }}>
            <div>
              <span className="badge badge-neutral" style={{ fontSize: '10px', marginBottom: '2px' }}>
                {selectedEvidence.type.toUpperCase()} EVIDENCE
              </span>
              <h3 id="evidence-detail-title" style={{ fontSize: '16px', fontWeight: 600 }}>
                {selectedEvidence.referenceNumber}
              </h3>
            </div>
            <button onClick={() => setSelectedEvidence(null)} className="btn-ghost" aria-label="Close evidence panel">
              <IconClose size={14} />
            </button>
          </div>

          <div style={{ padding: '20px', flex: 1, overflowY: 'auto' }}>
            <div style={{ marginBottom: '16px' }}>
              <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Entity</div>
              <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px' }}>
                {selectedEvidence.entityName}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Date</div>
                <div style={{ fontSize: '13px', fontWeight: 500, marginTop: '2px' }}>{selectedEvidence.date}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' }}>Amount</div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--ink)', marginTop: '2px' }}>
                  {formatRupees(selectedEvidence.amount)}
                </div>
              </div>
            </div>

            <div style={{
              padding: '12px',
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--hairline)',
              borderRadius: 'var(--radius-sm)',
              marginBottom: '16px',
            }}>
              <div style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                Operational Auditor Finding
              </div>
              <div style={{ fontSize: '13px', color: 'var(--ink)', lineHeight: 1.5 }}>
                {selectedEvidence.note}
              </div>
            </div>

            <div style={{ fontSize: '11px', color: 'var(--muted)', lineHeight: 1.5 }}>
              Evidence is drawn from records stored in this workspace.
            </div>
          </div>

          <div style={{ padding: '14px 20px', borderTop: '1px solid var(--hairline)', backgroundColor: 'var(--surface-alt)' }}>
            <button
              onClick={() => {
                if (selectedEvidence.type === 'invoice') {
                  onNavigate('/receivables');
                } else {
                  onNavigate('/finance');
                }
              }}
              className="btn-primary"
              style={{ width: '100%', fontSize: '13px' }}
            >
              View In {selectedEvidence.type === 'invoice' ? 'Receivables' : 'Finance'} Register &rarr;
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
