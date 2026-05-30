import React from 'react';
import {exportUrl} from '../api';

function Stat({label, value, color}) {
    return (
        <div className='text-xs'>
            <div style={{color: '#8A95A8'}}>{label}</div>
            <div style={{color: color || '#fff', fontWeight: 700}}>{value}</div>
        </div>
    );
}

export default function TopBar({
    stats,
    showAudit,
    onToggleAudit,
    onToggleTuning,
    showTuning,
}) {
    return (
        <header
            className='h-16 px-5 flex items-center justify-between'
            style={{
                background: '#121D30',
                borderBottom: '1px solid rgba(255,255,255,0.1)',
            }}
        >
            <div className='flex items-center gap-3'>
                <div className='text-white font-bold text-lg'>Valsoft</div>
                <div style={{color: '#8A95A8'}}>Fraud Hunter</div>
            </div>

            <div className='flex items-center gap-4'>
                <Stat
                    label='Flagged'
                    value={stats?.flagged ?? '...'}
                    color='#F97316'
                />
                <Stat label='Reviewed' value={stats?.reviewed ?? '...'} />
                <Stat
                    label='Escalated'
                    value={stats?.escalated ?? '...'}
                    color='#EF4444'
                />
                <Stat
                    label='Dismissed'
                    value={stats?.dismissed ?? '...'}
                    color='#8A95A8'
                />
                <Stat
                    label='Cutoff'
                    value={stats?.active_cutoff ?? '...'}
                    color='#EAB308'
                />
            </div>

            <div className='flex items-center gap-2'>
                <a
                    href={exportUrl()}
                    className='px-3 py-1.5 rounded text-xs'
                    style={{
                        border: '1px solid rgba(255,255,255,0.2)',
                        color: '#8A95A8',
                    }}
                >
                    Export Flags CSV
                </a>
                <button
                    onClick={onToggleTuning}
                    className='px-3 py-1.5 rounded text-xs'
                    style={{
                        border: '1px solid rgba(255,255,255,0.2)',
                        color: showTuning ? '#fff' : '#8A95A8',
                        background: showTuning ? '#1A6BFF' : 'transparent',
                    }}
                >
                    Settings
                </button>
                <button
                    onClick={onToggleAudit}
                    className='px-3 py-1.5 rounded text-xs'
                    style={{
                        border: '1px solid rgba(255,255,255,0.2)',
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
