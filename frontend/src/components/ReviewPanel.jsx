import React, {useState} from 'react';

const RISK_COLORS = {
    critical: '#EF4444',
    high: '#F97316',
    review: '#EAB308',
    low: '#22C55E',
};

function Badge({label, value, mono}) {
    return (
        <span
            className='inline-flex flex-col items-center px-3 py-1.5 rounded text-xs'
            style={{
                background: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.08)',
            }}
        >
            <span style={{color: '#8A95A8'}}>{label}</span>
            <span
                className={`mt-0.5 text-white font-medium ${mono ? 'font-mono' : ''}`}
            >
                {value}
            </span>
        </span>
    );
}

function SignalPill({family, score, reason}) {
    const [show, setShow] = useState(false);
    const label = family.replace(/_/g, ' ').toLowerCase();
    return (
        <div className='relative inline-block'>
            <button
                className='inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-opacity'
                style={{
                    background: 'rgba(26,107,255,0.15)',
                    border: '1px solid rgba(26,107,255,0.35)',
                    color: '#7CB3FF',
                }}
                onMouseEnter={() => setShow(true)}
                onMouseLeave={() => setShow(false)}
                onClick={() => setShow((v) => !v)}
            >
                {label}
                <span
                    className='rounded px-1 py-0.5 text-white font-bold text-xs'
                    style={{background: '#1A6BFF'}}
                >
                    +{score}
                </span>
            </button>
            {show && reason && (
                <div
                    className='absolute bottom-full mb-1 left-0 z-50 max-w-xs rounded p-2 text-xs shadow-lg'
                    style={{
                        background: '#0B1221',
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: '#fff',
                        whiteSpace: 'normal',
                        minWidth: 220,
                    }}
                >
                    {reason}
                </div>
            )}
        </div>
    );
}

export default function ReviewPanel({
    transaction,
    allTransactions,
    onApprove,
    onDismiss,
    onEscalate,
    onUndo,
    hasUndo,
    toast,
    getAdjustedScore,
}) {
    if (!transaction) {
        return (
            <main
                className='flex-1 flex items-center justify-center'
                style={{background: '#0B1221'}}
            >
                <div className='text-center' style={{color: '#8A95A8'}}>
                    <div className='text-4xl mb-3'>🔍</div>
                    <div className='text-sm'>
                        Select a transaction from the queue to review
                    </div>
                    <div
                        className='text-xs mt-2'
                        style={{color: 'rgba(255,255,255,0.2)'}}
                    >
                        Press J / K to navigate
                    </div>
                </div>
            </main>
        );
    }

    const tx = transaction;
    const score = getAdjustedScore(tx.transaction_id, tx.fraud_score);
    const risk = tx.risk_label;
    const amount = Number(tx.amount);
    const amountColor = score >= 45 ? RISK_COLORS.high : '#fff';

    // Card context: find other txns for this card
    const cardTxns = allTransactions
        .filter(
            (t) =>
                t.card_id === tx.card_id &&
                t.transaction_id !== tx.transaction_id,
        )
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, 5);

    const cardMedian = tx.supporting_evidence?.card_median_amount;
    const cardPriorCats = tx.supporting_evidence?.prior_categories || [];
    const cardCountries =
        tx.supporting_evidence?.card_merchant_country_history || [];

    // Cross-card signals
    const deviceCount = tx.supporting_evidence?.device_card_count;
    const ipCount = tx.supporting_evidence?.ip_card_count;
    const merchantBurst = tx.supporting_evidence?.merchant_unique_cards_24h;

    // Signal breakdown for pills
    const signals = tx.signal_breakdown || [];

    // Map family → first matching human reason
    const familyReasonMap = {};
    const codes = tx.reason_codes || [];
    const reasons = tx.human_readable_reasons || [];
    signals.forEach((sig) => {
        const matchingReason = reasons.find(
            (r) =>
                sig.family
                    .toLowerCase()
                    .includes(r.toLowerCase().slice(0, 5)) || r.length > 0,
        );
        familyReasonMap[sig.family] =
            reasons[signals.indexOf(sig)] || reasons[0] || '';
    });

    // Timestamp display
    const tsDisplay = tx.timestamp
        ? new Date(tx.timestamp).toLocaleString()
        : tx.timestamp;

    return (
        <main
            className='flex-1 flex flex-col overflow-hidden'
            style={{background: '#0B1221', position: 'relative'}}
        >
            {/* Toast */}
            {toast && (
                <div
                    className='fixed top-4 right-4 z-50 rounded px-4 py-2 text-sm text-white shadow-lg'
                    style={{
                        background: '#1A6BFF',
                        border: '1px solid rgba(255,255,255,0.15)',
                        maxWidth: 360,
                    }}
                >
                    {toast}
                </div>
            )}

            <div className='flex-1 overflow-y-auto px-8 py-6'>
                {/* Header: amount */}
                <div className='flex items-start justify-between mb-6'>
                    <div>
                        <div
                            className='text-5xl font-bold'
                            style={{color: amountColor}}
                        >
                            ${amount.toFixed(2)}
                        </div>
                        <div
                            className='mt-1 text-sm'
                            style={{color: '#8A95A8'}}
                        >
                            {tx.transaction_id}
                        </div>
                    </div>
                    <div
                        className='flex flex-col items-end gap-1'
                        style={{color: '#8A95A8', fontSize: 12}}
                    >
                        <span
                            className='uppercase font-bold text-xs px-2 py-1 rounded'
                            style={{
                                background: RISK_COLORS[risk],
                                color: '#fff',
                            }}
                        >
                            {risk}
                        </span>
                        <span>Score: {score}</span>
                    </div>
                </div>

                {/* Metadata badges */}
                <div className='flex flex-wrap gap-2 mb-6'>
                    <Badge label='Merchant' value={tx.merchant_name} />
                    <Badge label='Category' value={tx.merchant_category} />
                    <Badge label='Channel' value={tx.channel} />
                    <Badge
                        label='Country'
                        value={`${tx.cardholder_country} → ${tx.merchant_country}`}
                    />
                    <Badge label='Timestamp' value={tsDisplay} />
                    {tx.device_id && (
                        <Badge label='Device' value={tx.device_id} mono />
                    )}
                </div>

                {/* Card context */}
                <div
                    className='rounded p-4 mb-6'
                    style={{
                        background: '#152035',
                        border: '1px solid rgba(255,255,255,0.08)',
                    }}
                >
                    <div
                        className='text-xs font-semibold mb-2 uppercase tracking-wider'
                        style={{color: '#8A95A8'}}
                    >
                        Card Context — {tx.card_id}
                    </div>
                    <div className='flex flex-wrap gap-4 text-xs'>
                        {cardMedian != null && (
                            <span style={{color: '#fff'}}>
                                Median:{' '}
                                <strong>${cardMedian.toFixed(2)}</strong>
                            </span>
                        )}
                        {cardPriorCats.length > 0 && (
                            <span style={{color: '#fff'}}>
                                Categories:{' '}
                                <strong>
                                    {cardPriorCats.slice(0, 5).join(', ')}
                                </strong>
                            </span>
                        )}
                        {cardCountries.length > 0 && (
                            <span style={{color: '#fff'}}>
                                Merchant countries:{' '}
                                <strong>{cardCountries.join(', ')}</strong>
                            </span>
                        )}
                        {tx.supporting_evidence?.prior_channels && (
                            <span style={{color: '#fff'}}>
                                Channels:{' '}
                                <strong>
                                    {tx.supporting_evidence.prior_channels.join(
                                        ', ',
                                    )}
                                </strong>
                            </span>
                        )}
                        {deviceCount != null && (
                            <span
                                style={{
                                    color:
                                        deviceCount >= 4
                                            ? RISK_COLORS.critical
                                            : RISK_COLORS.review,
                                }}
                            >
                                Device used by {deviceCount} cards
                            </span>
                        )}
                        {ipCount != null && (
                            <span style={{color: RISK_COLORS.review}}>
                                IP used by {ipCount} cards
                            </span>
                        )}
                        {merchantBurst != null && merchantBurst >= 6 && (
                            <span style={{color: RISK_COLORS.high}}>
                                Merchant burst: {merchantBurst} cards/24h
                            </span>
                        )}
                    </div>
                </div>

                {/* Score bar + signal pills */}
                <div className='mb-6'>
                    <div
                        className='flex justify-between text-xs mb-1'
                        style={{color: '#8A95A8'}}
                    >
                        <span>Fraud Score</span>
                        <span className='text-white font-bold'>
                            {score} / 100
                        </span>
                    </div>
                    <div
                        className='h-2 rounded-full overflow-hidden'
                        style={{background: 'rgba(255,255,255,0.08)'}}
                    >
                        <div
                            className='h-full rounded-full transition-all'
                            style={{
                                width: `${score}%`,
                                background: RISK_COLORS[risk] || '#888',
                            }}
                        />
                    </div>
                    <div className='flex flex-wrap gap-2 mt-3'>
                        {signals.map((sig) => (
                            <SignalPill
                                key={sig.family}
                                family={sig.family}
                                score={sig.score}
                                reason={reasons[signals.indexOf(sig)] || ''}
                            />
                        ))}
                    </div>
                    {reasons.length > 0 && (
                        <div className='mt-3 space-y-1'>
                            {reasons.map((r, i) => (
                                <div
                                    key={i}
                                    className='text-xs rounded px-3 py-1.5'
                                    style={{
                                        background: 'rgba(255,255,255,0.04)',
                                        color: '#C8D0DE',
                                    }}
                                >
                                    {r}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Related transactions on this card */}
                {cardTxns.length > 0 && (
                    <div>
                        <div
                            className='text-xs font-semibold mb-2 uppercase tracking-wider'
                            style={{color: '#8A95A8'}}
                        >
                            Recent transactions — {tx.card_id}
                        </div>
                        <div
                            className='rounded overflow-hidden'
                            style={{border: '1px solid rgba(255,255,255,0.08)'}}
                        >
                            <table className='w-full text-xs'>
                                <thead>
                                    <tr style={{background: '#152035'}}>
                                        <th
                                            className='px-3 py-2 text-left'
                                            style={{
                                                color: '#8A95A8',
                                                fontWeight: 500,
                                            }}
                                        >
                                            ID
                                        </th>
                                        <th
                                            className='px-3 py-2 text-left'
                                            style={{
                                                color: '#8A95A8',
                                                fontWeight: 500,
                                            }}
                                        >
                                            Merchant
                                        </th>
                                        <th
                                            className='px-3 py-2 text-right'
                                            style={{
                                                color: '#8A95A8',
                                                fontWeight: 500,
                                            }}
                                        >
                                            Amount
                                        </th>
                                        <th
                                            className='px-3 py-2 text-right'
                                            style={{
                                                color: '#8A95A8',
                                                fontWeight: 500,
                                            }}
                                        >
                                            Score
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {cardTxns.map((t) => (
                                        <tr
                                            key={t.transaction_id}
                                            style={{
                                                borderTop:
                                                    '1px solid rgba(255,255,255,0.04)',
                                            }}
                                        >
                                            <td
                                                className='px-3 py-1.5 font-mono'
                                                style={{color: '#8A95A8'}}
                                            >
                                                {t.transaction_id}
                                            </td>
                                            <td
                                                className='px-3 py-1.5'
                                                style={{color: '#fff'}}
                                            >
                                                {t.merchant_name}
                                            </td>
                                            <td
                                                className='px-3 py-1.5 text-right'
                                                style={{color: '#fff'}}
                                            >
                                                ${Number(t.amount).toFixed(2)}
                                            </td>
                                            <td className='px-3 py-1.5 text-right'>
                                                <span
                                                    className='inline-block rounded px-1.5 py-0.5 font-bold text-white'
                                                    style={{
                                                        background:
                                                            RISK_COLORS[
                                                                t.risk_label
                                                            ] || '#555',
                                                        fontSize: 10,
                                                    }}
                                                >
                                                    {t.fraud_score}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {/* Action bar — sticky bottom */}
            <div
                className='shrink-0 flex items-center gap-3 px-8 py-4'
                style={{
                    background: '#121D30',
                    borderTop: '1px solid rgba(255,255,255,0.10)',
                }}
            >
                <button
                    onClick={onEscalate}
                    className='flex items-center gap-2 px-4 py-2 rounded text-sm font-medium transition-colors'
                    style={{border: '1px solid #EF4444', color: '#EF4444'}}
                >
                    <span className='text-xs opacity-60'>[E]</span> Escalate
                </button>
                <button
                    onClick={onApprove}
                    className='flex items-center gap-2 px-4 py-2 rounded text-sm font-medium transition-colors'
                    style={{border: '1px solid #22C55E', color: '#22C55E'}}
                >
                    <span className='text-xs opacity-60'>[A]</span> Approve
                </button>
                <button
                    onClick={onDismiss}
                    className='flex items-center gap-2 px-4 py-2 rounded text-sm font-medium transition-colors'
                    style={{
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: '#8A95A8',
                    }}
                >
                    <span className='text-xs opacity-60'>[D]</span> Dismiss
                </button>
                <div className='flex-1' />
                <button
                    onClick={onUndo}
                    disabled={!hasUndo}
                    className='text-xs transition-opacity'
                    style={{
                        color: hasUndo ? '#8A95A8' : 'rgba(255,255,255,0.15)',
                    }}
                >
                    [Z] Undo
                </button>
                <span
                    className='text-xs'
                    style={{color: 'rgba(255,255,255,0.2)'}}
                >
                    J/K navigate · ? help
                </span>
            </div>
        </main>
    );
}
