import React from 'react';
import {exportUrl} from '../api';

function Stat({label, value, color, title}) {
    return (
        <div
            className='flex flex-col items-center px-3 py-1.5 rounded'
            style={{
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                minWidth: 64,
            }}
            title={title}
        >
            <div className='flex items-center gap-1'>
                {color && (
                    <span
                        className='inline-block w-2 h-2 rounded-full flex-shrink-0'
                        style={{background: color}}
                    />
                )}
                <span
                    className='text-sm font-bold'
                    style={{color: color || '#0F172A'}}
                >
                    {value ?? '…'}
                </span>
            </div>
            <div className='text-xs mt-0' style={{color: '#64748B'}}>
                {label}
            </div>
        </div>
    );
}

export default function TopBar({
    stats,
    showAudit,
    onToggleAudit,
    onToggleHelp,
}) {
    return (
        <header
            className='px-5 flex items-center justify-between gap-4'
            style={{
                background: '#FFFFFF',
                borderBottom: '2px solid #E2E8F0',
                height: 56,
                flexShrink: 0,
            }}
        >
            {/* Brand */}
            <div className='flex items-center gap-2 shrink-0'>
                <span className='font-extrabold text-xl' style={{color: '#0F172A'}}>Valsoft</span>
                <span className='font-semibold text-base' style={{color: '#1A6BFF'}}>Fraud Hunter</span>
            </div>

            {/* Stats */}
            <div className='flex items-center gap-2' style={{flexShrink: 0}}>
                <Stat
                    label='Flagged'
                    value={stats?.flagged ?? '…'}
                    color='#F97316'
                    title='Total transactions waiting for your review'
                />
                <Stat
                    label='Reviewed'
                    value={stats?.reviewed ?? '…'}
                    title='Decisions you have made so far this session'
                />
                <Stat
                    label='Escalated'
                    value={stats?.escalated ?? '…'}
                    color='#EF4444'
                    title='Transactions you sent to a senior analyst as urgent'
                />
                <Stat
                    label='Dismissed'
                    value={stats?.dismissed ?? '…'}
                    color='#6B7280'
                    title='Transactions you marked as false alarms'
                />
                <Stat
                    label='Threshold'
                    value={stats?.active_cutoff ?? '…'}
                    color='#EAB308'
                    title='Minimum risk score needed to appear in the priority queue'
                />
            </div>

            {/* Buttons */}
            <div className='flex items-center gap-2 shrink-0'>
                <a
                    href={exportUrl()}
                    className='px-3 py-1.5 rounded text-xs font-medium'
                    style={{
                        border: '1px solid #CBD5E1',
                        color: '#334155',
                        background: '#F8FAFC',
                        textDecoration: 'none',
                        whiteSpace: 'nowrap',
                    }}
                    title='Download all flagged transactions as a spreadsheet'
                >
                    ⬇ Export CSV
                </a>
                <button
                    onClick={onToggleHelp}
                    className='px-3 py-1.5 rounded text-xs font-semibold'
                    style={{
                        border: '1px solid #BFDBFE',
                        color: '#1D4ED8',
                        background: '#EFF6FF',
                        whiteSpace: 'nowrap',
                    }}
                    title='Open the quick-start guide — explains every term and button'
                >
                    ? Help
                </button>
                <button
                    onClick={onToggleAudit}
                    className='px-3 py-1.5 rounded text-xs font-medium'
                    style={{
                        border: '1px solid #CBD5E1',
                        color: showAudit ? '#fff' : '#334155',
                        background: showAudit ? '#1A6BFF' : '#F8FAFC',
                        whiteSpace: 'nowrap',
                    }}
                    title='Show or hide your decision history panel on the right'
                >
                    📋 History
                </button>
            </div>
        </header>
    );
}

