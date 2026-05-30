import React, {useState} from 'react';
import {exportAuditUrl} from '../api';

const COLORS = {
    approve: '#22C55E',
    dismiss: '#6B7280',
    escalate: '#EF4444',
};

function Entry({entry, isLatest, onUndoLatest, canUndoLatest}) {
    const [open, setOpen] = useState(false);
    const c = COLORS[entry.action] || '#8A95A8';
    const signals = (entry.signal_breakdown || [])
        .map((s) => `${s.family} +${s.score}`)
        .join(' · ');

    return (
        <div
            className='border-b px-3 py-2'
            style={{borderColor: 'rgba(255,255,255,0.06)'}}
        >
            <button
                onClick={() => setOpen((v) => !v)}
                className='w-full text-left'
            >
                <div className='flex items-center justify-between text-xs'>
                    <span style={{color: '#8A95A8'}}>
                        {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    <span
                        className='px-2 py-0.5 rounded uppercase'
                        style={{background: c, color: '#fff'}}
                    >
                        {entry.action}
                    </span>
                </div>
                <div className='text-xs mt-1' style={{color: '#fff'}}>
                    {entry.tx_id} · {entry.card_id} · $
                    {Number(entry.amount || 0).toFixed(2)} ·{' '}
                    {entry.merchant_name}
                </div>
                <div className='text-xs mt-1' style={{color: '#8A95A8'}}>
                    Signals: {signals || 'n/a'}
                </div>
                {entry.feedback_affected_count > 0 && (
                    <div className='text-xs mt-1' style={{color: '#EAB308'}}>
                        Feedback: {entry.feedback_affected_count} impacted
                        (shared:{' '}
                        {(entry.feedback_shared_reason_codes || []).join(', ')})
                    </div>
                )}
            </button>

            {open && (
                <div className='mt-2 text-xs' style={{color: '#C8D0DE'}}>
                    <div>fraud_score: {entry.fraud_score}</div>
                    <div>
                        reason_codes:{' '}
                        {(entry.reason_codes || []).join(', ') || 'n/a'}
                    </div>
                    {entry.reviewer_note && (
                        <div>note: {entry.reviewer_note}</div>
                    )}
                    {isLatest && (
                        <button
                            onClick={onUndoLatest}
                            disabled={!canUndoLatest}
                            className='mt-2 px-2 py-1 rounded text-xs'
                            style={{
                                border: '1px solid rgba(255,255,255,0.15)',
                                color: canUndoLatest
                                    ? '#8A95A8'
                                    : 'rgba(255,255,255,0.3)',
                            }}
                        >
                            Undo latest
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default function AuditLog({audit, onUndoLatest, canUndoLatest}) {
    const entries = audit || [];

    return (
        <aside
            className='w-84 shrink-0 flex flex-col'
            style={{
                background: '#121D30',
                borderLeft: '1px solid rgba(255,255,255,0.1)',
            }}
        >
            <div
                className='px-3 py-2 border-b'
                style={{borderColor: 'rgba(255,255,255,0.08)'}}
            >
                <div className='flex items-center justify-between'>
                    <div className='text-sm font-semibold text-white'>
                        Audit Log
                    </div>
                    <div className='text-xs' style={{color: '#8A95A8'}}>
                        {entries.length} decisions
                    </div>
                </div>
            </div>

            <div className='flex-1 overflow-y-auto'>
                {entries.length === 0 && (
                    <div className='text-xs p-3' style={{color: '#8A95A8'}}>
                        No decisions yet.
                    </div>
                )}
                {entries.map((entry, idx) => (
                    <Entry
                        key={`${entry.tx_id}-${idx}`}
                        entry={entry}
                        isLatest={idx === 0}
                        onUndoLatest={onUndoLatest}
                        canUndoLatest={canUndoLatest}
                    />
                ))}
            </div>

            <div
                className='p-3 border-t'
                style={{borderColor: 'rgba(255,255,255,0.08)'}}
            >
                <a
                    href={exportAuditUrl()}
                    className='block text-center px-3 py-2 rounded text-xs'
                    style={{
                        background: 'rgba(26,107,255,0.15)',
                        color: '#7CB3FF',
                    }}
                >
                    Export audit CSV
                </a>
            </div>
        </aside>
    );
}
