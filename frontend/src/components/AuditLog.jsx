import React from 'react';
import {exportUrl} from '../api';

const ACTION_COLORS = {
    approve: '#22C55E',
    dismiss: '#8A95A8',
    escalate: '#EF4444',
};

const ACTION_ICONS = {
    approve: '✓',
    dismiss: '✕',
    escalate: '↑',
};

function AuditEntry({entry}) {
    const color = ACTION_COLORS[entry.action] || '#fff';
    return (
        <div
            className='flex items-start gap-3 px-4 py-3 text-xs'
            style={{borderBottom: '1px solid rgba(255,255,255,0.05)'}}
        >
            <span
                className='shrink-0 w-5 h-5 flex items-center justify-center rounded-full font-bold mt-0.5'
                style={{background: color, color: '#fff', fontSize: 10}}
            >
                {ACTION_ICONS[entry.action] || '·'}
            </span>
            <div className='min-w-0 flex-1'>
                <div className='flex items-baseline justify-between gap-2'>
                    <span className='font-mono text-white'>{entry.tx_id}</span>
                    <span className='capitalize font-semibold' style={{color}}>
                        {entry.action}
                    </span>
                </div>
                {entry.reviewer_note && (
                    <div className='mt-0.5 truncate' style={{color: '#8A95A8'}}>
                        {entry.reviewer_note}
                    </div>
                )}
                <div
                    className='mt-0.5'
                    style={{color: 'rgba(255,255,255,0.25)'}}
                >
                    {new Date(entry.timestamp).toLocaleString()}
                </div>
            </div>
        </div>
    );
}

export default function AuditLog({audit}) {
    const entries = audit || [];

    return (
        <aside
            className='flex flex-col w-72 shrink-0'
            style={{
                background: '#121D30',
                borderLeft: '1px solid rgba(255,255,255,0.10)',
                height: 'calc(100vh - 64px)',
            }}
        >
            {/* Header */}
            <div
                className='flex items-center justify-between px-4 py-3 shrink-0'
                style={{borderBottom: '1px solid rgba(255,255,255,0.10)'}}
            >
                <span className='text-sm font-semibold text-white'>
                    Audit Log
                </span>
                <span className='text-xs' style={{color: '#8A95A8'}}>
                    {entries.length} decisions
                </span>
            </div>

            {/* Entries */}
            <div className='flex-1 overflow-y-auto'>
                {entries.length === 0 && (
                    <div
                        className='px-4 py-8 text-center text-xs'
                        style={{color: '#8A95A8'}}
                    >
                        No decisions yet. Review a transaction to get started.
                    </div>
                )}
                {[...entries].reverse().map((entry, i) => (
                    <AuditEntry key={`${entry.tx_id}-${i}`} entry={entry} />
                ))}
            </div>

            {/* Footer: export */}
            <div
                className='shrink-0 px-4 py-3'
                style={{borderTop: '1px solid rgba(255,255,255,0.10)'}}
            >
                <a
                    href={exportUrl()}
                    download='transactions_flagged.csv'
                    className='block w-full text-center py-2 rounded text-xs font-medium transition-colors'
                    style={{
                        background: 'rgba(26,107,255,0.15)',
                        border: '1px solid rgba(26,107,255,0.35)',
                        color: '#7CB3FF',
                    }}
                >
                    Export flagged CSV
                </a>
            </div>
        </aside>
    );
}
