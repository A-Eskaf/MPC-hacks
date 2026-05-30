import React from 'react';
import {exportUrl} from '../api';

const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

function StatBadge({label, value, color}) {
    return (
        <span className='flex items-center gap-1 text-sm'>
            <span style={{color: color || '#8A95A8'}}>{label}:</span>
            <span className='text-white font-semibold'>{value}</span>
        </span>
    );
}

export default function TopBar({stats, showAudit, onToggleAudit}) {
    const flagged = stats?.flagged ?? '…';
    const reviewed = stats?.reviewed ?? '…';
    const confirmed = stats?.confirmed ?? '…';
    const dismissed = stats?.dismissed ?? '…';
    const remaining = stats?.remaining ?? '…';

    return (
        <header
            className='flex items-center justify-between px-6 h-16 shrink-0'
            style={{
                background: '#121D30',
                borderBottom: '1px solid rgba(255,255,255,0.10)',
            }}
        >
            {/* Left: brand */}
            <div className='flex items-center gap-3'>
                <span className='text-white font-bold text-lg tracking-tight'>
                    Valsoft
                </span>
                <span style={{color: '#8A95A8', fontWeight: 400}}>
                    Fraud Hunter
                </span>
            </div>

            {/* Centre: stats */}
            <div className='flex items-center gap-5'>
                <StatBadge
                    label='Flagged'
                    value={flagged}
                    color={RISK_COLORS.high}
                />
                <span style={{color: 'rgba(255,255,255,0.15)'}}>·</span>
                <StatBadge label='Reviewed' value={reviewed} />
                <span style={{color: 'rgba(255,255,255,0.15)'}}>·</span>
                <StatBadge
                    label='Confirmed'
                    value={confirmed}
                    color={RISK_COLORS.critical}
                />
                <span style={{color: 'rgba(255,255,255,0.15)'}}>·</span>
                <StatBadge
                    label='Dismissed'
                    value={dismissed}
                    color={RISK_COLORS.low}
                />
                <span style={{color: 'rgba(255,255,255,0.15)'}}>·</span>
                <StatBadge
                    label='Remaining'
                    value={remaining}
                    color={RISK_COLORS.review}
                />
            </div>

            {/* Right: buttons */}
            <div className='flex items-center gap-3'>
                <a
                    href={exportUrl()}
                    download='transactions_flagged.csv'
                    className='px-3 py-1.5 text-xs rounded'
                    style={{
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: '#8A95A8',
                    }}
                >
                    Export CSV
                </a>
                <button
                    onClick={onToggleAudit}
                    className='px-3 py-1.5 text-xs rounded transition-colors'
                    style={{
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: showAudit ? '#fff' : '#8A95A8',
                        background: showAudit ? '#1A6BFF' : 'transparent',
                    }}
                >
                    Audit Log
                </button>
            </div>
        </header>
    );
}
