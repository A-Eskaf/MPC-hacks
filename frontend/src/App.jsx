import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
    fetchTransactions,
    fetchStatsWithCutoff,
    fetchAudit,
    postReview,
    postFeedback,
    undoLastReview,
} from './api';
import {useKeyboardNav} from './hooks/useKeyboardNav';
import {useFeedbackLoop} from './hooks/useFeedbackLoop';
import TopBar from './components/TopBar';
import Sidebar from './components/Sidebar';
import ReviewPanel from './components/ReviewPanel';
import AuditLog from './components/AuditLog';

const FLOOR = 35;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export default function App() {
    const [transactions, setTransactions] = useState([]);
    const [stats, setStats] = useState(null);
    const [audit, setAudit] = useState([]);

    const [selectedId, setSelectedId] = useState(null);
    const [showAudit, setShowAudit] = useState(true);
    const [showHelp, setShowHelp] = useState(false);
    const [toast, setToast] = useState(null);

    const [q, setQ] = useState('');
    const [debouncedQ, setDebouncedQ] = useState('');
    const [riskFilter, setRiskFilter] = useState([
        'critical',
        'high',
        'review',
    ]);
    const [channel, setChannel] = useState('all');
    const [sort, setSort] = useState('score_desc');

    const [baseCutoff, setBaseCutoff] = useState(FLOOR);
    const [fpCost, setFpCost] = useState(5);
    const [fraudCost, setFraudCost] = useState(8);
    const [showTuning, setShowTuning] = useState(false);
    const [cutoffOverride, setCutoffOverride] = useState(null);

    const [activeTabIndex, setActiveTabIndex] = useState(0);
    const [cardTimelineIndex, setCardTimelineIndex] = useState(0);

    const searchRef = useRef(null);
    const toastTimer = useRef(null);

    const adjustedCutoff = clamp(
        baseCutoff + (fpCost - fraudCost) * 2,
        FLOOR,
        95,
    );
    const effectiveCutoff = cutoffOverride ?? adjustedCutoff;

    const {
        getDisplayScore,
        getDisplayRiskLabel,
        submitAction,
        undoLast,
        canUndo,
    } = useFeedbackLoop(transactions);

    useEffect(() => {
        const id = setTimeout(() => setDebouncedQ(q.trim()), 150);
        return () => clearTimeout(id);
    }, [q]);

    const showToast = useCallback((message) => {
        setToast(message);
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), 3000);
    }, []);

    const loadData = useCallback(async () => {
        const riskLabel = riskFilter.length ? riskFilter.join(',') : null;
        const txs = await fetchTransactions({
            q: debouncedQ || undefined,
            risk_label: riskLabel || undefined,
            channel: channel === 'all' ? undefined : channel,
            is_flagged: true,
            sort,
            cutoff: effectiveCutoff,
        });
        const st = await fetchStatsWithCutoff(effectiveCutoff);
        const aud = await fetchAudit();

        setTransactions(txs);
        setStats(st);
        setAudit(aud);
        setBaseCutoff(st.base_cutoff || FLOOR);

        setSelectedId((prev) => {
            if (prev && txs.find((t) => t.transaction_id === prev)) return prev;
            return txs[0]?.transaction_id || null;
        });
    }, [channel, debouncedQ, effectiveCutoff, riskFilter, sort]);

    useEffect(() => {
        loadData().catch((err) => console.error(err));
    }, [loadData]);

    const queue = useMemo(() => {
        return transactions
            .map((tx) => ({
                ...tx,
                display_score: getDisplayScore(
                    tx.transaction_id,
                    tx.fraud_score,
                ),
                display_risk_label: getDisplayRiskLabel(
                    tx.transaction_id,
                    tx.fraud_score,
                ),
            }))
            .sort((a, b) => b.display_score - a.display_score);
    }, [transactions, getDisplayScore, getDisplayRiskLabel]);

    const activeQueue = queue.filter(
        (tx) => tx.display_score >= effectiveCutoff,
    );
    const deprioritisedQueue = queue.filter(
        (tx) => tx.display_score < effectiveCutoff,
    );

    const txIds = activeQueue.map((tx) => tx.transaction_id);

    const selectedTx =
        queue.find((tx) => tx.transaction_id === selectedId) || null;

    const jumpNext = useCallback(() => {
        if (txIds.length === 0) return;
        const idx = txIds.indexOf(selectedId);
        if (idx < 0) {
            setSelectedId(txIds[0]);
            return;
        }
        setSelectedId(txIds[Math.min(idx + 1, txIds.length - 1)]);
    }, [selectedId, txIds]);

    const jumpPrev = useCallback(() => {
        if (txIds.length === 0) return;
        const idx = txIds.indexOf(selectedId);
        if (idx < 0) {
            setSelectedId(txIds[0]);
            return;
        }
        setSelectedId(txIds[Math.max(idx - 1, 0)]);
    }, [selectedId, txIds]);

    const handleAction = useCallback(
        async (action) => {
            if (!selectedId) return;
            const tx = queue.find((x) => x.transaction_id === selectedId);
            if (!tx) return;

            const local = submitAction(selectedId, action);
            await postReview({txId: selectedId, action});

            if (action === 'dismiss' || action === 'escalate') {
                await postFeedback({txId: selectedId, action});
            }

            if (action === 'dismiss' && local.affected_count > 0) {
                showToast(
                    `Dismissed ${selectedId}\n${local.affected_count} similar transactions deprioritised`,
                );
            } else if (action === 'escalate' && local.affected_count > 0) {
                showToast(
                    `Escalated ${selectedId}\n${local.affected_count} similar transactions prioritised`,
                );
            } else {
                showToast(`${action.toUpperCase()} ${selectedId}`);
            }

            jumpNext();
            const aud = await fetchAudit();
            const st = await fetchStatsWithCutoff(effectiveCutoff);
            setAudit(aud);
            setStats(st);
        },
        [selectedId, queue, submitAction, showToast, jumpNext, effectiveCutoff],
    );

    const handleUndo = useCallback(async () => {
        if (!canUndo) return;
        undoLast();
        await undoLastReview();
        setAudit(await fetchAudit());
        showToast('Undo applied');
    }, [canUndo, undoLast, showToast]);

    useKeyboardNav({
        txIds,
        selectedId,
        onSelect: setSelectedId,
        onApprove: () => handleAction('approve'),
        onDismiss: () => handleAction('dismiss'),
        onEscalate: () => handleAction('escalate'),
        onUndo: handleUndo,
        onHelp: () => setShowHelp((v) => !v),
        onFocusSearch: () => searchRef.current?.focus(),
        onEscape: () => {
            setShowHelp(false);
            if (document.activeElement === searchRef.current) {
                setQ('');
                searchRef.current?.blur();
            }
        },
        onTabJump: (idx) => setActiveTabIndex(clamp(idx, 0, 4)),
        onCardTimelineLeft: () =>
            setCardTimelineIndex((v) => Math.max(0, v - 1)),
        onCardTimelineRight: () => setCardTimelineIndex((v) => v + 1),
    });

    return (
        <div className='flex flex-col h-screen' style={{background: '#0B1221'}}>
            <TopBar
                stats={stats}
                showAudit={showAudit}
                onToggleAudit={() => setShowAudit((v) => !v)}
                onToggleTuning={() => setShowTuning((v) => !v)}
                showTuning={showTuning}
            />

            {showTuning && (
                <div
                    className='px-6 py-3 grid grid-cols-1 md:grid-cols-2 gap-4'
                    style={{
                        background: '#121D30',
                        borderBottom: '1px solid rgba(255,255,255,0.1)',
                    }}
                >
                    <label className='text-xs' style={{color: '#8A95A8'}}>
                        False positive cost: {fpCost}
                        <input
                            type='range'
                            min={1}
                            max={10}
                            value={fpCost}
                            onChange={(e) => setFpCost(Number(e.target.value))}
                            className='w-full mt-1'
                            style={{accentColor: '#1A6BFF'}}
                        />
                    </label>
                    <label className='text-xs' style={{color: '#8A95A8'}}>
                        Missed fraud cost: {fraudCost}
                        <input
                            type='range'
                            min={1}
                            max={10}
                            value={fraudCost}
                            onChange={(e) =>
                                setFraudCost(Number(e.target.value))
                            }
                            className='w-full mt-1'
                            style={{accentColor: '#1A6BFF'}}
                        />
                    </label>
                    <div
                        className='text-xs col-span-full'
                        style={{color: '#C8D0DE'}}
                    >
                        Ratio: {(fraudCost / fpCost).toFixed(1)}x. Cutoff now{' '}
                        {effectiveCutoff} (base {baseCutoff}).
                    </div>
                </div>
            )}

            <div className='flex flex-1 overflow-hidden'>
                <Sidebar
                    searchRef={searchRef}
                    searchValue={q}
                    onSearchChange={setQ}
                    riskFilter={riskFilter}
                    onRiskFilterChange={setRiskFilter}
                    channel={channel}
                    onChannelChange={setChannel}
                    sort={sort}
                    onSortChange={setSort}
                    cutoff={effectiveCutoff}
                    baseCutoff={baseCutoff}
                    onCutoffChange={setCutoffOverride}
                    activeQueue={activeQueue}
                    deprioritisedQueue={deprioritisedQueue}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                />

                <ReviewPanel
                    transaction={selectedTx}
                    activeTabIndex={activeTabIndex}
                    onTabChange={setActiveTabIndex}
                    cardTimelineIndex={cardTimelineIndex}
                    setCardTimelineIndex={setCardTimelineIndex}
                    onApprove={() => handleAction('approve')}
                    onDismiss={() => handleAction('dismiss')}
                    onEscalate={() => handleAction('escalate')}
                    onUndo={handleUndo}
                    canUndo={canUndo}
                    toast={toast}
                />

                {showAudit && (
                    <AuditLog
                        audit={audit}
                        onUndoLatest={handleUndo}
                        canUndoLatest={canUndo}
                    />
                )}
            </div>

            {showHelp && (
                <div
                    className='fixed inset-0 z-50 flex items-center justify-center'
                    style={{background: 'rgba(0,0,0,0.7)'}}
                    onClick={() => setShowHelp(false)}
                >
                    <div
                        className='rounded-xl p-6 max-w-xl w-full mx-4'
                        style={{
                            background: '#121D30',
                            border: '1px solid rgba(255,255,255,0.15)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className='text-white font-semibold mb-3'>
                            Keyboard Shortcuts
                        </div>
                        <div className='grid grid-cols-2 gap-2 text-sm'>
                            {[
                                ['J', 'Next in queue'],
                                ['K', 'Previous in queue'],
                                ['A', 'Approve current'],
                                ['D', 'Dismiss current'],
                                ['E', 'Escalate current'],
                                ['Z', 'Undo last action'],
                                ['/', 'Focus search'],
                                ['Escape', 'Clear search / close modal'],
                                ['1-5', 'Jump to context tab'],
                                ['← / →', 'Card timeline tiles'],
                                ['?', 'Toggle this overlay'],
                            ].map(([k, v]) => (
                                <div
                                    key={k}
                                    className='flex items-center gap-2'
                                >
                                    <kbd
                                        className='px-2 py-0.5 rounded text-xs'
                                        style={{
                                            background: '#152035',
                                            color: '#7CB3FF',
                                            border: '1px solid rgba(255,255,255,0.15)',
                                        }}
                                    >
                                        {k}
                                    </kbd>
                                    <span style={{color: '#C8D0DE'}}>{v}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
