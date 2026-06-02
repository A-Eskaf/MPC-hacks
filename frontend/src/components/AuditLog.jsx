import React, {useState} from 'react';
import {exportAuditUrl} from '../api';
import {formatTime} from '../utils/dateUtils';

/**
 * Colors and readable labels for each decision type:
 * ✓ Approved  = green  (transaction was legitimate)
 * ✕ Dismissed = gray   (false alarm, lower priority)
 * 🚨 Escalated = red   (urgent, sent to senior analyst)
 */
const ACTION_COLORS = {
    approve: '#22C55E',
    dismiss: '#6B7280',
    escalate: '#EF4444',
};

const ACTION_LABELS = {
    approve: '✓ Approved',
    dismiss: '✕ Dismissed',
    escalate: '🚨 Escalated',
};

const ACTION_MEANINGS = {
    approve: 'Marked as legitimate — transaction cleared',
    dismiss: 'Marked as false alarm — lowered in priority',
    escalate: 'Marked as urgent — sent for senior review',
};

function Entry({entry, isLatest, onUndoLatest, canUndoLatest, timezone}) {
    const [open, setOpen] = useState(false);
    const color = ACTION_COLORS[entry.action] || '#8A95A8';
    const signals = (entry.signal_breakdown || [])
        .map((s) => `${s.family} +${s.score}`)
        .join(' · ');

    return (
        <div
            className='border-b px-3 py-3'
            style={{
                borderColor: '#E2E8F0',
                background: isLatest ? '#FAFFFE' : '#FFFFFF',
            }}
        >
            <button
                onClick={() => setOpen((v) => !v)}
                className='w-full text-left'
            >
                {/* Time + action badge */}
                <div className='flex items-center justify-between text-xs'>
                    <span style={{color: '#64748B'}} title='When this decision was made'>
                        🕐 {formatTime(entry.timestamp, timezone)}
                    </span>
                    <span
                        className='px-2 py-0.5 rounded text-xs font-bold'
                        style={{background: color, color: '#fff'}}
                        title={ACTION_MEANINGS[entry.action]}
                    >
                        {ACTION_LABELS[entry.action] || entry.action?.toUpperCase()}
                    </span>
                </div>
                {/* Transaction details */}
                <div className='text-xs mt-1 font-semibold' style={{color: '#0F172A'}}>
                    {entry.tx_id}
                </div>
                <div className='text-xs mt-0.5' style={{color: '#475569'}}>
                    Card: {entry.card_id} · Amount: ${Number(entry.amount || 0).toFixed(2)} · Store: {entry.merchant_name}
                </div>
                {/* Fraud signals summary */}
                {signals && (
                    <div className='text-xs mt-1' style={{color: '#64748B'}}>
                        Fraud signals triggered: {signals}
                    </div>
                )}
                {/* Feedback ripple */}
                {entry.feedback_affected_count > 0 && (
                    <div
                        className='text-xs mt-1 rounded px-2 py-1'
                        style={{color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A'}}
                    >
                        ⚡ Your decision affected {entry.feedback_affected_count} other similar transaction(s)
                        {(entry.feedback_shared_reason_codes || []).length > 0 && (
                            <span> (shared signal: {entry.feedback_shared_reason_codes.join(', ')})</span>
                        )}
                    </div>
                )}
                {/* Expand hint */}
                <div className='text-xs mt-1' style={{color: '#94A3B8'}}>
                    {open ? '▲ Hide details' : '▼ Show full details'}
                </div>
            </button>

            {/* Expanded details */}
            {open && (
                <div
                    className='mt-2 text-xs rounded p-2'
                    style={{color: '#334155', background: '#F8FAFC', border: '1px solid #E2E8F0'}}
                >
                    <div>
                        <strong>Risk Score:</strong> {entry.fraud_score} / 100
                        <span style={{color: '#64748B'}}> (higher = more suspicious)</span>
                    </div>
                    <div className='mt-1'>
                        <strong>Fraud Signal Codes:</strong>{' '}
                        {(entry.reason_codes || []).join(', ') || 'None recorded'}
                    </div>
                    <div className='mt-1'>
                        <strong>Decision Meaning:</strong>{' '}
                        <span style={{color: color}}>
                            {ACTION_MEANINGS[entry.action] || entry.action}
                        </span>
                    </div>
                    {entry.reviewer_note && (
                        <div className='mt-1'>
                            <strong>Reviewer Note:</strong> {entry.reviewer_note}
                        </div>
                    )}
                    {isLatest && (
                        <button
                            onClick={onUndoLatest}
                            disabled={!canUndoLatest}
                            className='mt-2 px-3 py-1 rounded text-xs font-medium'
                            style={{
                                border: '1px solid #CBD5E1',
                                color: canUndoLatest ? '#475569' : '#CBD5E1',
                                background: canUndoLatest ? '#F8FAFC' : 'transparent',
                                cursor: canUndoLatest ? 'pointer' : 'not-allowed',
                            }}
                        >
                            ↩ Undo This Decision
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default function AuditLog({audit, onUndoLatest, canUndoLatest, timezone}) {
    const entries = audit || [];

    return (
        <aside
            className='w-84 shrink-0 flex flex-col'
            style={{
                background: '#FFFFFF',
                borderLeft: '2px solid #E2E8F0',
            }}
        >
            <div
                className='px-3 py-3 border-b'
                style={{borderColor: '#E2E8F0', background: '#F8FAFC'}}
            >
                <div className='flex items-center justify-between'>
                    <div>
                        <div
                            className='text-sm font-bold'
                            style={{color: '#0F172A'}}
                        >
                            📋 Review History
                        </div>
                        <div className='text-xs mt-0.5' style={{color: '#64748B'}}>
                            Every decision you make is recorded here
                        </div>
                    </div>
                    <div
                        className='text-xs px-2 py-1 rounded font-bold'
                        style={{background: '#EFF6FF', color: '#1D4ED8'}}
                    >
                        {entries.length} decision{entries.length !== 1 ? 's' : ''}
                    </div>
                </div>
            </div>

            <div className='flex-1 overflow-y-auto'>
                {entries.length === 0 && (
                    <div className='text-xs p-4 text-center' style={{color: '#64748B'}}>
                        <div className='text-2xl mb-2'>📭</div>
                        No decisions yet.
                        <br />
                        Select a transaction on the left, review the evidence,
                        then use the <strong>Approve</strong>, <strong>Dismiss</strong>, or{' '}
                        <strong>Escalate</strong> buttons to make your first decision.
                    </div>
                )}
                {entries.map((entry, idx) => (
                    <Entry
                        key={`${entry.tx_id}-${idx}`}
                        entry={entry}
                        isLatest={idx === 0}
                        onUndoLatest={onUndoLatest}
                        canUndoLatest={canUndoLatest}
                        timezone={timezone}
                    />
                ))}
            </div>

            <div className='p-3 border-t' style={{borderColor: '#E2E8F0'}}>
                <a
                    href={exportAuditUrl()}
                    className='block text-center px-3 py-2 rounded text-xs font-medium'
                    style={{
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                        border: '1px solid #BFDBFE',
                        textDecoration: 'none',
                    }}
                    title='Download a spreadsheet of all decisions made in this session'
                >
                    ⬇ Download Review History (CSV)
                </a>
            </div>
        </aside>
    );
}


