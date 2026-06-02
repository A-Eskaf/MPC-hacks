import React from 'react';

/**
 * RISK LEVEL COLOR GUIDE (shown inline next to each transaction)
 * Each color tells you how dangerous this transaction looks:
 *   🔴 Critical  = act immediately (score 80–100)
 *   🟠 High      = act soon       (score 60–79)
 *   🟡 Review    = use judgment   (score 40–59)
 *   🟢 Low       = likely safe    (score below 40)
 */
const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

const RISK_LABELS = {
    critical: '🔴 Critical',
    high: '🟠 High Risk',
    review: '🟡 Needs Review',
    low: '🟢 Low Risk',
};

/**
 * A single row in the transaction list.
 * Shows: Risk level badge  |  Transaction ID  |  Store  |  Amount
 * Blue left border = currently selected transaction
 */
function QueueRow({tx, selectedId, onSelect}) {
    const isSelected = tx.transaction_id === selectedId;
    const riskColor = RISK_COLORS[tx.display_risk_label] || '#94A3B8';
    return (
        <button
            onClick={() => onSelect(tx.transaction_id)}
            className='w-full text-left px-3 py-2 border-b'
            style={{
                background: isSelected ? '#EEF4FF' : '#FFFFFF',
                borderColor: '#E2E8F0',
                borderLeft: isSelected
                    ? '4px solid #1A6BFF'
                    : '4px solid transparent',
            }}
            title={`Click to review this transaction. Risk: ${tx.display_risk_label}, Score: ${tx.display_score}/100`}
        >
            {/* Top row: risk badge + score */}
            <div className='flex items-center justify-between gap-2'>
                <span
                    className='text-xs font-bold px-2 py-0.5 rounded-full'
                    style={{
                        background: riskColor,
                        color: '#fff',
                        fontSize: 10,
                    }}
                >
                    {RISK_LABELS[tx.display_risk_label] ||
                        tx.display_risk_label}
                </span>
                <span
                    className='text-xs font-mono font-bold'
                    style={{color: riskColor}}
                    title='Fraud score out of 100'
                >
                    {tx.display_score}/100
                </span>
            </div>
            {/* Bottom row: store + amount */}
            <div className='flex items-center justify-between mt-1 text-xs'>
                <span
                    className='truncate font-medium'
                    style={{color: '#0F172A', maxWidth: 130}}
                    title='Store or merchant name'
                >
                    {tx.merchant_name}
                </span>
                <span
                    className='font-mono'
                    style={{color: '#475569'}}
                    title='Transaction amount'
                >
                    ${Number(tx.amount).toFixed(2)}
                </span>
            </div>
            {/* Transaction ID (small, below) */}
            <div
                className='mt-0.5 text-xs font-mono'
                style={{color: '#94A3B8', fontSize: 10}}
            >
                ID: {tx.transaction_id}
            </div>
        </button>
    );
}

export default function Sidebar({
    searchRef,
    searchValue,
    onSearchChange,
    riskFilter,
    onRiskFilterChange,
    channel,
    onChannelChange,
    sort,
    onSortChange,
    cutoff,
    baseCutoff,
    onCutoffChange,
    activeQueue,
    deprioritisedQueue,
    selectedId,
    onSelect,
}) {
    const toggleRisk = (label) => {
        const next = riskFilter.includes(label)
            ? riskFilter.filter((x) => x !== label)
            : [...riskFilter, label];
        onRiskFilterChange(next);
    };

    return (
        <aside
            className='w-80 shrink-0 flex flex-col overflow-y-auto'
            style={{
                background: '#FFFFFF',
                borderRight: '2px solid #E2E8F0',
            }}
        >
            {/* ── Search & Filters ── */}
            <div className='p-3 border-b' style={{borderColor: '#E2E8F0'}}>
                {/* Search */}
                <div
                    className='text-xs font-semibold mb-1'
                    style={{color: '#0F172A'}}
                >
                    🔍 Search Transactions
                </div>
                <input
                    ref={searchRef}
                    value={searchValue}
                    onChange={(e) => onSearchChange(e.target.value)}
                    placeholder='Type a transaction ID, store name, card, device, IP, or fraud reason…'
                    className='w-full rounded px-3 py-2 text-xs'
                    style={{
                        background: '#F8FAFC',
                        color: '#0F172A',
                        border: '1px solid #CBD5E1',
                    }}
                />
                <div className='mt-1 text-xs' style={{color: '#64748B'}}>
                    Searches across: transaction ID (e.g. tx_001002), store
                    name, card number, device ID, IP address, and fraud signal
                    text.
                </div>

                {/* Risk level filter */}
                <div
                    className='mt-3 text-xs font-semibold mb-1'
                    style={{color: '#0F172A'}}
                >
                    Show Risk Levels (click to toggle on/off)
                </div>
                <div className='flex gap-1 flex-wrap'>
                    {[
                        {
                            key: 'critical',
                            label: '🔴 Critical',
                            color: '#EF4444',
                        },
                        {key: 'high', label: '🟠 High Risk', color: '#F97316'},
                        {
                            key: 'review',
                            label: '🟡 Needs Review',
                            color: '#EAB308',
                        },
                        {key: 'low', label: '🟢 Low Risk', color: '#22C55E'},
                    ].map(({key, label}) => (
                        <button
                            key={key}
                            onClick={() => toggleRisk(key)}
                            className='px-2 py-0.5 text-xs rounded'
                            style={{
                                background: riskFilter.includes(key)
                                    ? RISK_COLORS[key]
                                    : '#F1F5F9',
                                color: riskFilter.includes(key)
                                    ? '#fff'
                                    : '#475569',
                                border: riskFilter.includes(key)
                                    ? 'none'
                                    : '1px solid #E2E8F0',
                                fontWeight: riskFilter.includes(key)
                                    ? 700
                                    : 400,
                            }}
                            title={
                                riskFilter.includes(key)
                                    ? `Click to HIDE ${label} transactions`
                                    : `Click to SHOW ${label} transactions`
                            }
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <div className='mt-1 text-xs' style={{color: '#64748B'}}>
                    {riskFilter.length === 4
                        ? 'All risk levels shown. Click a button above to hide that level.'
                        : `Showing: ${riskFilter.join(', ')}. Click a highlighted button to hide it.`}
                </div>

                {/* Payment type + sort */}
                <div className='mt-3 grid grid-cols-2 gap-2'>
                    <div>
                        <div
                            className='text-xs font-semibold mb-1'
                            style={{color: '#0F172A'}}
                        >
                            Payment Type
                        </div>
                        <select
                            value={channel}
                            onChange={(e) => onChannelChange(e.target.value)}
                            className='w-full rounded px-2 py-1.5 text-xs'
                            style={{
                                background: '#F8FAFC',
                                color: '#334155',
                                border: '1px solid #CBD5E1',
                            }}
                            title='Filter by how the payment was made'
                        >
                            <option value='all'>All Payment Types</option>
                            <option value='online'>Online (internet)</option>
                            <option value='in_person'>
                                In-Person (card swipe)
                            </option>
                            <option value='atm'>ATM Withdrawal</option>
                        </select>
                    </div>
                    <div>
                        <div
                            className='text-xs font-semibold mb-1'
                            style={{color: '#0F172A'}}
                        >
                            Sort Order
                        </div>
                        <select
                            value={sort}
                            onChange={(e) => onSortChange(e.target.value)}
                            className='w-full rounded px-2 py-1.5 text-xs'
                            style={{
                                background: '#F8FAFC',
                                color: '#334155',
                                border: '1px solid #CBD5E1',
                            }}
                            title='Choose how the list is ordered'
                        >
                            <option value='score_desc'>
                                Highest Risk First ↓
                            </option>
                            <option value='score_asc'>
                                Lowest Risk First ↑
                            </option>
                            <option value='amount_desc'>
                                Largest Amount First ↓
                            </option>
                            <option value='ts_desc'>Most Recent First ↓</option>
                            <option value='ts_asc'>Oldest First ↑</option>
                        </select>
                    </div>
                </div>
                <div className='mt-1 text-xs' style={{color: '#64748B'}}>
                    Sort only changes ordering — it does NOT affect fraud
                    scores.
                </div>
            </div>

            {/* ── Priority Queue ── */}
            <div
                className='px-3 py-2 flex items-center gap-2'
                style={{
                    background: '#EFF6FF',
                    borderBottom: '1px solid #BFDBFE',
                }}
            >
                <span className='text-xs font-bold' style={{color: '#1D4ED8'}}>
                    ⚡ Priority Queue — Review These First
                </span>
                <span
                    className='text-xs px-2 py-0.5 rounded-full font-bold'
                    style={{background: '#1D4ED8', color: '#fff'}}
                >
                    {activeQueue.length}
                </span>
            </div>

            <div>
                {activeQueue.length === 0 && (
                    <div
                        className='px-3 py-4 text-xs text-center'
                        style={{color: '#64748B'}}
                    >
                        No transactions in the priority queue.
                        <br />
                        Try lowering the threshold or adjusting the risk filter.
                    </div>
                )}
                {activeQueue.map((tx) => (
                    <QueueRow
                        key={tx.transaction_id}
                        tx={tx}
                        selectedId={selectedId}
                        onSelect={onSelect}
                    />
                ))}

                {deprioritisedQueue.length > 0 && (
                    <>
                        <div
                            className='px-3 py-2 flex items-center gap-2'
                            style={{
                                background: '#F8FAFC',
                                borderTop: '1px solid #E2E8F0',
                                borderBottom: '1px solid #E2E8F0',
                            }}
                        >
                            <span
                                className='text-xs font-semibold'
                                style={{color: '#64748B'}}
                            >
                                ⏳ Lower Priority — Can Review Later
                            </span>
                            <span
                                className='text-xs px-2 py-0.5 rounded-full'
                                style={{
                                    background: '#E2E8F0',
                                    color: '#475569',
                                }}
                            >
                                {deprioritisedQueue.length}
                            </span>
                        </div>
                        <div
                            className='px-3 py-1 text-xs'
                            style={{color: '#94A3B8'}}
                        >
                            These scored below the threshold ({cutoff}). They
                            may still be fraud but are less urgent.
                        </div>
                        {deprioritisedQueue.map((tx) => (
                            <QueueRow
                                key={tx.transaction_id}
                                tx={tx}
                                selectedId={selectedId}
                                onSelect={onSelect}
                            />
                        ))}
                    </>
                )}
            </div>
        </aside>
    );
}
