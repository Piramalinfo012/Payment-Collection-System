import React, { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, FileText, IndianRupee, PhoneCall, Plus, Search } from 'lucide-react';
import { motion } from 'motion/react';
import {
  CreditNoteRecord,
  EnrichedParty,
  FollowUp,
  FOLLOW_UP_STATUS_OPTIONS,
  InvoiceRecord,
  PaymentReceipt,
  User,
} from '../../types';
import { computePartyFifoLedger } from '../../services/recoveryEngine';
import { formatDateDisplay, formatINR } from '../../utils/formatters';
import { EmptyState, PaginationBar, StatusText } from '../ui/CommonUI';
import { EASE_OUT_EXPO, MotionCard, SlidingTabs } from '../ui/MotionPrimitives';
import { PremiumSelect } from '../ui/PremiumSelect';

interface FollowUpsViewProps {
  followUps: FollowUp[];
  parties: EnrichedParty[];
  invoices?: InvoiceRecord[];
  payments?: PaymentReceipt[];
  creditNotes?: CreditNoteRecord[];
  users: User[];
  isAdmin: boolean;
  onAddFollowUp: (party?: EnrichedParty) => void;
  onSelectPartyByCode: (partyCode: string) => void;
}

const PAGE_SIZE = 10;

export function FollowUpsView({
  followUps,
  parties,
  invoices = [],
  payments = [],
  creditNotes = [],
  users,
  isAdmin,
  onAddFollowUp,
  onSelectPartyByCode,
}: FollowUpsViewProps) {
  const todayISO = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  }, []);

  const [activeTab, setActiveTab] = useState<'logs' | 'overdue_bills'>('logs');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState(todayISO);
  const [page, setPage] = useState(1);
  const [overduePage, setOverduePage] = useState(1);

  const userMap = new Map(users.map((u) => [u.id, u.name]));

  const partyLookup = useMemo(() => {
    const byCode = new Map<string, EnrichedParty>();
    const byName = new Map<string, EnrichedParty>();
    for (const p of parties) {
      if (p.customerCode) byCode.set(p.customerCode.trim().toLowerCase(), p);
      if (p.partyName) byName.set(p.partyName.trim().toLowerCase(), p);
    }
    return { byCode, byName };
  }, [parties]);

  const uniqueFollowUpPartiesCount = useMemo(() => {
    const keys = new Set<string>();
    for (const f of followUps) {
      const codeKey = f.partyCode.trim().toLowerCase();
      const nameKey = f.partyName.trim().toLowerCase();
      const matched = partyLookup.byCode.get(codeKey) || partyLookup.byName.get(nameKey);
      keys.add(matched ? matched.customerCode.trim().toLowerCase() : codeKey || nameKey);
    }
    return keys.size;
  }, [followUps, partyLookup]);

  const groupedFollowUps = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...followUps]
      .filter((f) => {
        if (
          q &&
          !f.partyName.toLowerCase().includes(q) &&
          !f.partyCode.toLowerCase().includes(q) &&
          !f.discussionNotes.toLowerCase().includes(q)
        ) {
          return false;
        }
        if (statusFilter !== 'ALL' && f.status !== statusFilter) return false;
        if (userFilter !== 'ALL' && f.userId !== userFilter) return false;
        if (
          dateFilter &&
          f.followUpDate !== dateFilter &&
          f.nextFollowUpDate !== dateFilter &&
          f.nextPaymentDate !== dateFilter
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) =>
        `${b.followUpDate} ${b.followUpTime}`.localeCompare(
          `${a.followUpDate} ${a.followUpTime}`
        )
      );

    const grouped = new Map<
      string,
      { latest: FollowUp; logCount: number; matchedParty?: EnrichedParty }
    >();
    for (const f of sorted) {
      const codeKey = f.partyCode.trim().toLowerCase();
      const nameKey = f.partyName.trim().toLowerCase();
      const matchedParty =
        partyLookup.byCode.get(codeKey) || partyLookup.byName.get(nameKey);
      const key = matchedParty
        ? matchedParty.customerCode.trim().toLowerCase()
        : codeKey || nameKey;

      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, { latest: f, logCount: 1, matchedParty });
      } else {
        existing.logCount += 1;
      }
    }

    return Array.from(grouped.values());
  }, [followUps, search, statusFilter, userFilter, dateFilter, partyLookup]);

  const totalPages = Math.max(1, Math.ceil(groupedFollowUps.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = groupedFollowUps.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  const statusTone = (status: FollowUp['status']) => {
    if (
      status === 'Full Payment Received' ||
      status === 'Part Payment Received'
    )
      return 'success';
    if (status === 'Payment Promised') return 'info';
    if (
      status === 'Payment Dispute' ||
      status === 'Not Connected' ||
      status === 'Call Not Answered'
    )
      return 'danger';
    return 'warning';
  };

  const overdueBills = useMemo(() => {
    const rows: Array<{
      id: string;
      party: EnrichedParty;
      overdueBillsCount: number;
      vchNos: string[];
      oldestBillDate: string;
      totalBillAmount: number;
      totalPendingAmount: number;
      maxAgeDays: number;
      maxOverdueDays: number;
    }> = [];

    parties.forEach((party) => {
      if (party.totalOutstanding <= 0) return;
      const pName = party.partyName.trim().toLowerCase();
      const pInvoices = invoices.filter(
        (inv) =>
          inv.partyCode === party.customerCode ||
          (pName && inv.partyName.trim().toLowerCase() === pName)
      );
      if (pInvoices.length === 0) return;

      const pReceived = payments
        .filter(
          (p) =>
            p.partyCode === party.customerCode ||
            (pName && p.partyName.trim().toLowerCase() === pName)
        )
        .reduce((s, p) => s + p.receivedAmount, 0);

      const pCredits = creditNotes
        .filter(
          (c) =>
            c.partyCode === party.customerCode ||
            (pName && c.partyName.trim().toLowerCase() === pName)
        )
        .reduce((s, c) => s + c.amount, 0);

      const fifo = computePartyFifoLedger(
        pInvoices,
        pReceived,
        pCredits,
        party.creditDays
      );

      const partyOverdueItems = fifo.items.filter(
        (item) => item.isOverdue && item.pendingAmount > 0
      );
      if (partyOverdueItems.length > 0) {
        rows.push({
          id: party.customerCode,
          party,
          overdueBillsCount: partyOverdueItems.length,
          vchNos: partyOverdueItems.map((i) => i.invoice.vchNo),
          oldestBillDate: partyOverdueItems[0].invoice.date,
          totalBillAmount: partyOverdueItems.reduce(
            (s, i) => s + i.invoice.amount,
            0
          ),
          totalPendingAmount: partyOverdueItems.reduce(
            (s, i) => s + i.pendingAmount,
            0
          ),
          maxAgeDays: Math.max(...partyOverdueItems.map((i) => i.ageDays)),
          maxOverdueDays: Math.max(...partyOverdueItems.map((i) => i.overdueDays)),
        });
      }
    });

    return rows.sort((a, b) => b.maxOverdueDays - a.maxOverdueDays);
  }, [parties, invoices, payments, creditNotes]);

  const filteredOverdueBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overdueBills.filter((row) => {
      if (userFilter !== 'ALL' && row.party.assignedUserId !== userFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.party.partyName.toLowerCase().includes(q) ||
        row.party.customerCode.toLowerCase().includes(q) ||
        row.vchNos.some((v) => v.toLowerCase().includes(q))
      );
    });
  }, [overdueBills, search, userFilter]);

  const overdueTotalPages = Math.max(
    1,
    Math.ceil(filteredOverdueBills.length / PAGE_SIZE)
  );
  const safeOverduePage = Math.min(overduePage, overdueTotalPages);
  const pagedOverdueBills = filteredOverdueBills.slice(
    (safeOverduePage - 1) * PAGE_SIZE,
    safeOverduePage * PAGE_SIZE
  );

  const summaryStats = useMemo(() => {
    const followedUpPartyKeys = new Set(
      followUps.map((f) => f.partyName.trim().toLowerCase()).filter(Boolean)
    );
    const outstandingParties = parties.filter((p) => p.totalOutstanding > 0);
    const pendingFollowUpParties = outstandingParties.filter(
      (p) =>
        (p.sheetFollowUpCount || 0) === 0 &&
        !followedUpPartyKeys.has(p.partyName.trim().toLowerCase())
    );
    const donePartiesCount = outstandingParties.length - pendingFollowUpParties.length;
    const recoveredParties = parties.filter((p) => p.totalRecovered > 0);
    const totalRecoveredAmt = recoveredParties.reduce((s, p) => s + p.totalRecovered, 0);
    const scheduledCount = followUps.filter(
      (f) => Boolean(f.nextFollowUpDate || f.nextPaymentDate)
    ).length;
    const committedAmt = followUps.reduce((s, f) => s + (f.commitmentAmount || 0), 0);

    return {
      pendingCount: pendingFollowUpParties.length,
      outstandingCount: outstandingParties.length,
      donePartiesCount,
      totalLogsCount: followUps.length,
      recoveredPartiesCount: recoveredParties.length,
      totalRecoveredAmt,
      scheduledCount,
      committedAmt,
    };
  }, [followUps, parties]);

  return (
    <div className="space-y-4">
      {/* 4 Enhanced Modern Summary Count Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MotionCard
          delay={0.02}
          className="relative overflow-hidden bg-gradient-to-br from-white via-white to-amber-50/60 border border-[#EAE2D9] hover:border-amber-300 rounded-2xl p-4.5 shadow-[0_6px_20px_-14px_rgba(217,119,6,0.28)] hover:shadow-[0_12px_24px_-14px_rgba(217,119,6,0.35)] transition-all"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-amber-400 to-orange-400" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-600 tracking-wide">
              Follow-up Pending
            </span>
            <div className="w-9 h-9 rounded-xl bg-amber-100/80 text-amber-700 flex items-center justify-center ring-1 ring-amber-200/60">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <p className="text-3xl font-extrabold font-mono tabular-nums text-amber-700 tracking-tight">
              {summaryStats.pendingCount}
            </p>
            <span className="text-[11px] font-medium text-amber-800 bg-amber-100/70 px-2 py-0.5 rounded-full">
              To Call
            </span>
          </div>
          <div className="mt-3 pt-2.5 border-t border-amber-100/80 flex items-center justify-between text-[11px] text-stone-500">
            <span>Out of {summaryStats.outstandingCount} due parties</span>
            <span className="font-mono font-semibold text-amber-700">
              {summaryStats.outstandingCount > 0
                ? `${Math.round((summaryStats.pendingCount / summaryStats.outstandingCount) * 100)}%`
                : '0%'}
            </span>
          </div>
        </MotionCard>

        <MotionCard
          delay={0.05}
          className="relative overflow-hidden bg-gradient-to-br from-white via-white to-orange-50/60 border border-[#EAE2D9] hover:border-orange-300 rounded-2xl p-4.5 shadow-[0_6px_20px_-14px_rgba(234,88,12,0.28)] hover:shadow-[0_12px_24px_-14px_rgba(234,88,12,0.35)] transition-all"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#EA580C] to-orange-400" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-600 tracking-wide">
              Follow-up Done
            </span>
            <div className="w-9 h-9 rounded-xl bg-orange-100/80 text-[#EA580C] flex items-center justify-center ring-1 ring-orange-200/60">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <p className="text-3xl font-extrabold font-mono tabular-nums text-stone-900 tracking-tight">
              {summaryStats.donePartiesCount}
            </p>
            <span className="text-[11px] font-medium text-[#C2410C] bg-orange-100/70 px-2 py-0.5 rounded-full">
              Parties
            </span>
          </div>
          <div className="mt-3 pt-2.5 border-t border-orange-100/80 flex items-center justify-between text-[11px] text-stone-500">
            <span>Total call logs recorded</span>
            <span className="font-mono font-semibold text-[#C2410C]">
              {summaryStats.totalLogsCount} calls
            </span>
          </div>
        </MotionCard>

        <MotionCard
          delay={0.08}
          className="relative overflow-hidden bg-gradient-to-br from-white via-white to-emerald-50/60 border border-[#EAE2D9] hover:border-emerald-300 rounded-2xl p-4.5 shadow-[0_6px_20px_-14px_rgba(5,150,105,0.28)] hover:shadow-[0_12px_24px_-14px_rgba(5,150,105,0.35)] transition-all"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-500 to-teal-400" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-600 tracking-wide">
              Payment Recovered
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-100/80 text-emerald-700 flex items-center justify-center ring-1 ring-emerald-200/60">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <p className="text-3xl font-extrabold font-mono tabular-nums text-emerald-700 tracking-tight">
              {summaryStats.recoveredPartiesCount}
            </p>
            <span className="text-[11px] font-medium text-emerald-800 bg-emerald-100/70 px-2 py-0.5 rounded-full">
              Recovered
            </span>
          </div>
          <div className="mt-3 pt-2.5 border-t border-emerald-100/80 flex items-center justify-between gap-2 text-[11px] text-stone-500">
            <span>Total collected</span>
            <span className="font-mono font-bold text-emerald-700 truncate">
              {formatINR(summaryStats.totalRecoveredAmt)}
            </span>
          </div>
        </MotionCard>

        <MotionCard
          delay={0.11}
          className="relative overflow-hidden bg-gradient-to-br from-white via-white to-blue-50/60 border border-[#EAE2D9] hover:border-blue-300 rounded-2xl p-4.5 shadow-[0_6px_20px_-14px_rgba(37,99,235,0.25)] hover:shadow-[0_12px_24px_-14px_rgba(37,99,235,0.32)] transition-all"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-blue-500 to-indigo-400" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-600 tracking-wide">
              Scheduled / Promised
            </span>
            <div className="w-9 h-9 rounded-xl bg-blue-100/80 text-blue-700 flex items-center justify-center ring-1 ring-blue-200/60">
              <CalendarClock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <p className="text-3xl font-extrabold font-mono tabular-nums text-blue-700 tracking-tight">
              {summaryStats.scheduledCount}
            </p>
            <span className="text-[11px] font-medium text-blue-800 bg-blue-100/70 px-2 py-0.5 rounded-full">
              Scheduled
            </span>
          </div>
          <div className="mt-3 pt-2.5 border-t border-blue-100/80 flex items-center justify-between gap-2 text-[11px] text-stone-500">
            <span>Committed amt</span>
            <span className="font-mono font-semibold text-blue-700 truncate">
              {formatINR(summaryStats.committedAmt)}
            </span>
          </div>
        </MotionCard>
      </div>

      <MotionCard delay={0.05} className="bg-white border border-[#EAE2D9] rounded-2xl p-4 shadow-[0_4px_16px_-12px_rgba(28,25,23,0.08)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SlidingTabs
            layoutId="followups-view-tabs"
            value={activeTab}
            onChange={(tab) => {
              setActiveTab(tab);
              setPage(1);
              setOverduePage(1);
            }}
            options={[
              { id: 'logs', label: `Follow-up Logs (${uniqueFollowUpPartiesCount})` },
              {
                id: 'overdue_bills',
                label: `Overdue Follow up (${overdueBills.length})`,
              },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
              setOverduePage(1);
            }}
            placeholder={
              activeTab === 'overdue_bills'
                ? 'Search party, code, or overdue Vch No...'
                : 'Search party, code, or discussion notes...'
            }
            className="w-full pl-9 pr-3 py-2 text-sm border border-[#E2D8CE] rounded-lg focus:outline-none focus:border-[#EA580C]"
          />
        </div>

        <PremiumSelect
          ariaLabel="Filter follow-up status"
          value={statusFilter}
          onChange={(val) => {
            setStatusFilter(val);
            setPage(1);
          }}
          className="min-w-[190px]"
          options={[
            { value: 'ALL', label: 'All Follow-up Statuses' },
            ...FOLLOW_UP_STATUS_OPTIONS.map((opt) => ({ value: opt, label: opt })),
          ]}
        />

        {isAdmin && (
          <PremiumSelect
            ariaLabel="Filter by officer"
            value={userFilter}
            onChange={(val) => {
              setUserFilter(val);
              setPage(1);
            }}
            className="min-w-[165px]"
            options={[
              { value: 'ALL', label: 'All Officers' },
              ...users.map((u) => ({ value: u.id, label: u.name, subLabel: u.role })),
            ]}
          />
        )}

        <div className="inline-flex items-center rounded-lg border border-[#E2D8CE] bg-[#FAF6F1] p-0.5">
          <button
            type="button"
            onClick={() => {
              setDateFilter(todayISO);
              setPage(1);
            }}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              dateFilter === todayISO
                ? 'bg-[#EA580C] text-white shadow-sm'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => {
              setDateFilter('');
              setPage(1);
            }}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              dateFilter === ''
                ? 'bg-[#EA580C] text-white shadow-sm'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            All
          </button>
        </div>

        <input
          type="date"
          aria-label="Filter by date"
          value={dateFilter}
          onChange={(e) => {
            setDateFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs border border-[#E2D8CE] rounded-lg bg-white focus:outline-none focus:border-[#EA580C]"
        />
        </div>
      </MotionCard>

      {activeTab === 'overdue_bills' ? (
        pagedOverdueBills.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No overdue bills found"
            description="All invoices matching your filters are either paid via FIFO or within credit period."
          />
        ) : (
          <MotionCard delay={0.1} className="bg-white border border-[#EAE2D9] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#FAF6F1] border-b border-[#EAE2D9] text-stone-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Party</th>
                    <th className="text-left px-4 py-3 font-semibold">Overdue Bills</th>
                    <th className="text-right px-4 py-3 font-semibold">Credit Period</th>
                    <th className="text-right px-4 py-3 font-semibold">Overdue Amt (FIFO)</th>
                    <th className="text-left px-4 py-3 font-semibold">Max Overdue</th>
                    <th className="text-left px-4 py-3 font-semibold">Officer</th>
                    <th className="text-right px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4ECE3]">
                  {pagedOverdueBills.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => onSelectPartyByCode(row.party.customerCode)}
                      className="hover:bg-orange-50/50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-stone-900">
                          {row.party.partyName}
                        </div>
                        <div className="text-[11px] font-mono text-stone-400">
                          {row.party.customerCode}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-stone-900">
                          {row.overdueBillsCount} {row.overdueBillsCount === 1 ? 'Bill' : 'Bills'}
                        </div>
                        <div className="text-[11px] font-mono text-stone-500">
                          {row.vchNos[0]}
                          {row.vchNos.length > 1 ? ` +${row.vchNos.length - 1} more` : ''} · Since{' '}
                          {formatDateDisplay(row.oldestBillDate)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap font-mono text-stone-700">
                        {row.party.creditDays} days
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-red-700 whitespace-nowrap">
                        {formatINR(row.totalPendingAmount)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusText
                          label={`+${row.maxOverdueDays}d overdue (${row.maxAgeDays}d age)`}
                          tone="danger"
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-stone-700">
                        {row.party.assignedUserName}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectPartyByCode(row.party.customerCode);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 bg-white hover:bg-stone-100 border border-[#E2D8CE] rounded-lg transition-colors"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Bill Details</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddFollowUp(row.party);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#C2410C] bg-orange-50 hover:bg-[#EA580C] hover:text-white border border-orange-200 rounded-lg transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Follow-up</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={safeOverduePage}
              totalPages={overdueTotalPages}
              totalItems={filteredOverdueBills.length}
              pageSize={PAGE_SIZE}
              onPageChange={setOverduePage}
            />
          </MotionCard>
        )
      ) : paged.length === 0 ? (
        <EmptyState
          icon={PhoneCall}
          title="No follow-ups match your filters"
          description="Log a new customer follow-up or adjust your status and date filters."
          actionLabel="Log Follow-up"
          onAction={() => onAddFollowUp()}
        />
      ) : (
        <MotionCard delay={0.1} className="bg-white border border-[#EAE2D9] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF6F1] border-b border-[#EAE2D9] text-stone-600">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Date & Time</th>
                  <th className="text-left px-4 py-3 font-semibold">Party</th>
                  <th className="text-left px-4 py-3 font-semibold">Status</th>
                  <th className="text-left px-4 py-3 font-semibold">Discussion Notes</th>
                  <th className="text-right px-4 py-3 font-semibold">Commitment</th>
                  <th className="text-left px-4 py-3 font-semibold">Promised Date</th>
                  <th className="text-left px-4 py-3 font-semibold">Next Follow-up</th>
                  <th className="text-left px-4 py-3 font-semibold">Officer</th>
                  <th className="text-right px-4 py-3 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4ECE3]">
                {paged.map(({ latest: f, logCount, matchedParty }) => {
                  return (
                  <tr
                    key={matchedParty ? matchedParty.customerCode : f.id}
                    onClick={() =>
                      onSelectPartyByCode(
                        matchedParty ? matchedParty.customerCode : f.partyCode
                      )
                    }
                    className="hover:bg-orange-50/50 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium text-stone-900">
                        {formatDateDisplay(f.followUpDate)}
                      </div>
                      <div className="text-[11px] font-mono text-stone-400">
                        {f.followUpTime}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-stone-900">
                          {f.partyName}
                        </span>
                        {logCount > 1 && (
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-orange-50 text-[#C2410C] border border-orange-200/70">
                            {logCount} logs
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-stone-400">
                        {f.partyCode} · {f.contactPerson}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusText label={f.status} tone={statusTone(f.status)} />
                    </td>
                    <td className="px-4 py-3 max-w-xs text-stone-700">
                      <p className="line-clamp-2">{f.discussionNotes}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-stone-900 whitespace-nowrap">
                      {f.commitmentAmount > 0 ? formatINR(f.commitmentAmount) : '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-stone-700">
                      {formatDateDisplay(f.nextPaymentDate)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-[#C2410C] font-medium">
                      {formatDateDisplay(f.nextFollowUpDate)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-stone-700">
                      {userMap.get(f.userId) || f.userId}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddFollowUp(matchedParty);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#C2410C] bg-orange-50 hover:bg-[#EA580C] hover:text-white border border-orange-200 rounded-lg transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Follow-up</span>
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={safePage}
            totalPages={totalPages}
            totalItems={groupedFollowUps.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </MotionCard>
      )}
    </div>
  );
}
