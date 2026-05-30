import React, {useMemo, useState} from 'react';

const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

const FILTER_CHIPS = ['All', 'critical', 'high', 'review'];

function ScoreBadge({score, risk}) {
    return (
        <span
            className='inline-flex items-center justify-center rounded px-2 py-0.5 text-xs font-bold text-white tabular-nums'
            style={{background: RISK_COLORS[risk] || '#555', minWidth: 32}}
        >
            {score}
        </span>
    );
}

export default function Sidebar({
    transactions,
    selectedId,
    onSelect,
    threshold,
    onThresholdChange,
    getAdjustedScore,
}) {
    const [filter, setFilter] = useState('All');

    const queue = useMemo(() => {
        return transactions
            .map((tx) => {
                const adj = getAdjustedScore(tx.transaction_id, tx.fraud_score);
                return {...tx, display_score: adj};
            })
            .filter((tx) => tx.display_score >= threshold)
            .filter((tx) => filter === 'All' || tx.risk_label === filter)
            .sort((a, b) => b.display_score - a.display_score);
    }, [transactions, threshold, filter, getAdjustedScore]);

    return (
        <aside
            className='flex flex-col w-72 shrink-0'
            style={{
                background: '#121D30',
                borderRight: '1px solid rgba(255,255,255,0.10)',
                height: 'calc(100vh - 64px)',
            }}
        >
            {/* Filter chips */}
            <div className='flex gap-1.5 px-3 pt-3 pb-2 shrink-0'>
                {FILTER_CHIPS.map((f) => (
                    <button
                        key={f}
                        onClick={() => setFilter(f)}
                        className='px-2 py-0.5 rounded text-xs font-medium transition-colors capitalize'
                        style={{
                            background:
                                filter === f
                                    ? '#1A6BFF'
                                    : 'rgba(255,255,255,0.06)',
                            color: filter === f ? '#fff' : '#8A95A8',
                        }}
                    >
                        {f}
                    </button>
                ))}
                <span
                    className='ml-auto text-xs'
                    style={{color: '#8A95A8', lineHeight: '24px'}}
                >
                    {queue.length}
                </span>
            </div>

            {/* Transaction queue */}
            <div className='flex-1 overflow-y-auto'>
                {queue.length === 0 && (
                    <div
                        className='px-4 py-8 text-center text-sm'
                        style={{color: '#8A95A8'}}
                    >
                        No transactions match this filter.
                    </div>
                )}
                {queue.map((tx) => {
                    const isSelected = tx.transaction_id === selectedId;
                    return (
                        <button
                            key={tx.transaction_id}
                            onClick={() => onSelect(tx.transaction_id)}
                            className='w-full text-left px-3 py-2.5 flex items-center gap-2 transition-colors'
                            style={{
                                background: isSelected
                                    ? '#152035'
                                    : 'transparent',
                                borderLeft: isSelected
                                    ? '3px solid #1A6BFF'
                                    : '3px solid transparent',
                                borderBottom:
                                    '1px solid rgba(255,255,255,0.04)',
                            }}
                        >
                            {/* tx_id */}
                            <div className='flex-1 min-w-0'>
                                <div className='flex items-center justify-between gap-2'>
                                    <span
                                        className='font-mono text-xs truncate'
                                        style={{
                                            color: isSelected
                                                ? '#fff'
                                                : '#8A95A8',
                                        }}
                                    >
                                        {tx.transaction_id}
                                    </span>
                                    <ScoreBadge
                                        score={tx.display_score}
                                        risk={tx.risk_label}
                                    />
                                </div>
                                <div className='flex items-center justify-between mt-0.5'>
                                    <span
                                        className='text-xs truncate'
                                        style={{color: '#fff', maxWidth: 140}}
                                    >
                                        {tx.merchant_name}
                                    </span>
                                    <span
                                        className='text-xs'
                                        style={{color: '#8A95A8'}}
                                    >
                                        ${Number(tx.amount).toFixed(2)}
                                    </span>
                                </div>
                            </div>
                        </button>
                    );
                })}
            </div>

            {/* Sensitivity slider */}
            <div
                className='shrink-0 px-4 py-3'
                style={{borderTop: '1px solid rgba(255,255,255,0.10)'}}
            >
                <div
                    className='flex justify-between text-xs mb-1'
                    style={{color: '#8A95A8'}}
                >
                    <span>Flag threshold</span>
                    <span className='text-white font-semibold'>
                        {threshold}
                    </span>
                </div>
                <input
                    type='range'
                    min={0}
                    max={100}
                    value={threshold}
                    onChange={(e) => onThresholdChange(Number(e.target.value))}
                    className='w-full h-1.5 rounded appearance-none cursor-pointer'
                    style={{accentColor: '#1A6BFF'}}
                />
                <div
                    className='flex justify-between text-xs mt-0.5'
                    style={{color: 'rgba(255,255,255,0.2)'}}
                >
                    <span>0</span>
                    <span>100</span>
                </div>
            </div>
        </aside>
    );
}
