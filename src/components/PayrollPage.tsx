import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../firebase';
import { collection, query, where, onSnapshot, addDoc, doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { UserProfile, PayrollRecord, Company, SalarySlipFormat } from '../types';
import { Plus, Check, X, DollarSign, Calendar, Filter, Download, ArrowRight, Wallet, AlertCircle, Clock, Trash2, Shield, Eye, TrendingUp, BarChart3, ChevronRight, PieChart, Mail, ShieldCheck, Settings2, Layout } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'motion/react';
import { format, parseISO, startOfMonth, endOfMonth, startOfYear, endOfYear } from 'date-fns';
import { logActivity } from '../services/activityService';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { QRCodeSVG } from 'qrcode.react';
import { numberToWords } from '../lib/utils';

const calculateTax = (grossAmount: number) => {
  // Simple progressive tax simulation
  if (grossAmount <= 15000) return 0;
  if (grossAmount <= 30000) return Math.round((grossAmount - 15000) * 0.05);
  if (grossAmount <= 60000) return Math.round(750 + (grossAmount - 30000) * 0.1);
  return Math.round(3750 + (grossAmount - 60000) * 0.2);
};

export default function PayrollPage({ user, company }: { user: UserProfile, company: Company | null }) {
  const navigate = useNavigate();
  const [employees, setEmployees] = useState<UserProfile[]>([]);
  const [payroll, setPayroll] = useState<PayrollRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear().toString());
  const [showAddModal, setShowAddModal] = useState(false);
  const [adjustingRecord, setAdjustingRecord] = useState<PayrollRecord | null>(null);
  const [showBreakdown, setShowBreakdown] = useState<string | null>(null); // employeeId for yearly breakdown
  const [viewingPayslip, setViewingPayslip] = useState<PayrollRecord | null>(null);
  const [showFormatDesigner, setShowFormatDesigner] = useState(false);
  const [slipFormat, setSlipFormat] = useState<SalarySlipFormat | null>(null);

  const canViewPayroll = user.role === 'admin' || user.role === 'manager';

  useEffect(() => {
    if (!canViewPayroll) return;

    const employeesQ = query(collection(db, 'users'), where('companyId', '==', user.companyId));
    
    let payrollQ;
    if (viewMode === 'monthly') {
      payrollQ = query(
        collection(db, 'payroll'), 
        where('companyId', '==', user.companyId), 
        where('month', '==', selectedMonth)
      );
    } else {
      payrollQ = query(
        collection(db, 'payroll'), 
        where('companyId', '==', user.companyId), 
        where('month', '>=', `${selectedYear}-01`),
        where('month', '<=', `${selectedYear}-12`)
      );
    }

    const unsubEmployees = onSnapshot(employeesQ, (snap) => {
      setEmployees(snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile)));
    });

    const unsubPayroll = onSnapshot(payrollQ, (snap) => {
      setPayroll(snap.docs.map(d => ({ id: d.id, ...d.data() } as PayrollRecord)));
    });

    const slipFormatQ = query(collection(db, 'salary_slip_formats'), where('companyId', '==', user.companyId));
    const unsubSlipFormat = onSnapshot(slipFormatQ, (snap) => {
      if (!snap.empty) {
        setSlipFormat({ id: snap.docs[0].id, ...snap.docs[0].data() } as SalarySlipFormat);
      } else {
        setSlipFormat(null);
      }
    });

    return () => {
      unsubEmployees();
      unsubPayroll();
      unsubSlipFormat();
    };
  }, [user.companyId, selectedMonth, selectedYear, viewMode, canViewPayroll]);

  const handleGeneratePayroll = async () => {
    setLoading(true);
    try {
      const existingIds = new Set(payroll.map(p => p.employeeId));
      const newRecords = [];

      for (const emp of employees) {
        if (!existingIds.has(emp.uid) && emp.salary) {
          const baseSalary = Math.round(emp.salary / 12);
          const taxAmount = calculateTax(baseSalary);
          const netSalary = baseSalary - taxAmount;
          
          newRecords.push({
            companyId: user.companyId,
            employeeId: emp.uid,
            employeeName: emp.name,
            month: selectedMonth,
            baseSalary,
            hra: 0,
            conveyance: 0,
            medical: 0,
            specialAllowance: 0,
            bonus: 0,
            epf: 0,
            healthInsurance: 0,
            professionalTax: 0,
            tds: 0,
            otherDeductions: 0,
            taxAmount,
            grossSalary: baseSalary,
            totalDeductions: taxAmount,
            netSalary,
            totalAmount: baseSalary,
            status: 'Pending',
            createdAt: new Date().toISOString()
          });
        }
      }

      if (newRecords.length === 0) {
        toast.info('No new payroll records to generate for this month.');
      } else {
        await Promise.all(newRecords.map(rec => addDoc(collection(db, 'payroll'), rec)));
        logActivity(user, 'DATA_EXPORT', `Bulk payroll generated for ${selectedMonth}`, undefined, selectedMonth);
        toast.success(`Generated ${newRecords.length} payroll records`);
      }
    } catch (error) {
      toast.error('Failed to generate payroll.');
    } finally {
      setLoading(false);
    }
  };

  const updateStatus = async (id: string, status: 'Paid' | 'Pending') => {
    try {
      await updateDoc(doc(db, 'payroll', id), {
        status,
        paidAt: status === 'Paid' ? new Date().toISOString() : null
      });
      toast.success(`Marked as ${status}`);
    } catch (error) {
      toast.error('Failed to update status.');
    }
  };

  const approveRecord = async (id: string) => {
    try {
      await updateDoc(doc(db, 'payroll', id), {
        approvedBy: user.uid,
        approvedAt: new Date().toISOString()
      });
      toast.success('Payslip approved for deployment');
    } catch (error) {
      toast.error('Approval sequence failed');
    }
  };

  const updateAmount = async (id: string, updates: Partial<PayrollRecord>) => {
    const record = payroll.find(p => p.id === id);
    if (!record) return;

    const baseSalary = updates.baseSalary ?? record.baseSalary;
    const bonus = updates.bonus ?? record.bonus ?? 0;
    const hra = updates.hra ?? record.hra ?? 0;
    const conveyance = updates.conveyance ?? record.conveyance ?? 0;
    const medical = updates.medical ?? record.medical ?? 0;
    const specialAllowance = updates.specialAllowance ?? record.specialAllowance ?? 0;
    
    const grossSalary = baseSalary + bonus + hra + conveyance + medical + specialAllowance;
    
    const epf = updates.epf ?? record.epf ?? 0;
    const healthInsurance = updates.healthInsurance ?? record.healthInsurance ?? 0;
    const professionalTax = updates.professionalTax ?? record.professionalTax ?? 0;
    const tds = updates.tds ?? record.tds ?? 0;
    const otherDeductions = updates.otherDeductions ?? record.otherDeductions ?? 0;
    
    const totalDeductions = epf + healthInsurance + professionalTax + tds + otherDeductions;
    const netSalary = grossSalary - totalDeductions;

    try {
      await updateDoc(doc(db, 'payroll', id), {
        ...updates,
        grossSalary,
        totalDeductions,
        netSalary,
        totalAmount: grossSalary // legacy
      });
      toast.success('Payroll record updated');
    } catch (error) {
      toast.error('Failed to update record');
    }
  };

  const deleteRecord = async (id: string) => {
    try {
       await deleteDoc(doc(db, 'payroll', id));
       toast.success('Record deleted');
    } catch (error) {
       toast.error('Delete failed');
    }
  };

  if (!canViewPayroll) {
    return (
      <div className="h-[60vh] flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 bg-rose-50 dark:bg-rose-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4 text-rose-500">
             <Shield size={32} />
          </div>
          <h2 className="text-2xl font-black text-slate-950 dark:text-white uppercase italic">Access Restricted</h2>
          <p className="text-slate-500 dark:text-dark-text-muted text-sm mt-2">Neural clearance required for payroll operations.</p>
        </div>
      </div>
    );
  }

  const totalBudget = payroll.reduce((sum, p) => sum + p.totalAmount, 0);
  const paidCount = payroll.filter(p => p.status === 'Paid').length;

  // Aggregate yearly data per employee
  const yearlyData = useMemo(() => {
    if (viewMode !== 'yearly') return [];
    
    const aggregation: Record<string, {
      employeeId: string;
      employeeName: string;
      totalBase: number;
      totalBonus: number;
      totalDeduction: number;
      totalTax: number;
      totalNet: number;
      months: string[];
    }> = {};

    payroll.forEach(rec => {
      if (!aggregation[rec.employeeId]) {
        aggregation[rec.employeeId] = {
          employeeId: rec.employeeId,
          employeeName: rec.employeeName,
          totalBase: 0,
          totalBonus: 0,
          totalDeduction: 0,
          totalTax: 0,
          totalNet: 0,
          months: []
        };
      }
      aggregation[rec.employeeId].totalBase += rec.baseSalary;
      aggregation[rec.employeeId].totalBonus += rec.bonus || 0;
      aggregation[rec.employeeId].totalDeduction += rec.deductions || rec.deduction || 0;
      aggregation[rec.employeeId].totalTax += rec.taxAmount || 0;
      aggregation[rec.employeeId].totalNet += rec.netSalary || rec.totalAmount;
      aggregation[rec.employeeId].months.push(rec.month);
    });

    return Object.values(aggregation).sort((a, b) => b.totalNet - a.totalNet);
  }, [payroll, viewMode]);

  if (!canViewPayroll) {
    return (
      <div className="p-8 flex flex-col items-center justify-center min-h-[60vh] text-center">
        <div className="w-20 h-20 bg-rose-50 dark:bg-rose-500/10 text-rose-500 rounded-3xl flex items-center justify-center mb-6">
          <Shield size={40} />
        </div>
        <h2 className="text-2xl font-black text-slate-900 dark:text-white mb-2">Restricted Access</h2>
        <p className="text-slate-500 dark:text-dark-text-muted max-w-sm font-medium">
          Your current security clearance does not allow viewing financial payroll records. Please contact your administrator for decryption authorization.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col xl:flex-row gap-10">
      {/* Sidebar: Summary & Selection */}
      <div className="w-full xl:w-[380px] space-y-8 min-w-[320px]">
        <div className="bg-slate-950 p-10 rounded-[40px] text-white overflow-hidden relative shadow-2xl">
          <div className="relative z-10">
            <div className="text-[10px] font-black uppercase tracking-[0.3em] text-slate-400 mb-8 flex items-center space-x-2">
               <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
               <span>Financial Nexvoura</span>
            </div>
            
            <div className="space-y-6">
              <div>
                <p className="text-slate-500 text-[10px] font-black uppercase tracking-widest mb-1">
                  {viewMode === 'monthly' ? 'Total Monthly Budget' : `Annual Spend (${selectedYear})`}
                </p>
                <h3 className="text-4xl font-black font-display italic tracking-tighter text-blue-400">
                  {company?.currency || '$'}{totalBudget.toLocaleString()}
                </h3>
              </div>

              <div className="bg-white/5 p-1 rounded-2xl border border-white/10 flex">
                <button 
                  onClick={() => setViewMode('monthly')}
                  className={`flex-1 flex items-center justify-center space-x-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                    viewMode === 'monthly' ? 'bg-white text-slate-950 shadow-lg' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Calendar size={14} />
                  <span>Monthly</span>
                </button>
                <button 
                  onClick={() => setViewMode('yearly')}
                  className={`flex-1 flex items-center justify-center space-x-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                    viewMode === 'yearly' ? 'bg-white text-slate-950 shadow-lg' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingUp size={14} />
                  <span>Yearly</span>
                </button>
              </div>
              
              <div className="grid grid-cols-2 gap-4 pt-4">
                <div className="bg-white/5 p-4 rounded-2xl border border-white/10">
                  <p className="text-slate-500 text-[8px] font-black uppercase tracking-widest mb-1">Efficiency</p>
                  <p className="text-sm font-black italic">{viewMode === 'monthly' ? `${paidCount}/${payroll.length} Paid` : `${payroll.length} Records`}</p>
                </div>
                <div className="bg-white/5 p-4 rounded-2xl border border-white/10">
                  <p className="text-slate-500 text-[8px] font-black uppercase tracking-widest mb-1">Cycle</p>
                  <p className="text-sm font-black italic uppercase tracking-tighter">{viewMode === 'monthly' ? selectedMonth : selectedYear}</p>
                </div>
              </div>
              
              <button 
                onClick={() => navigate('/settings')}
                className="w-full mt-6 flex items-center justify-center space-x-2 py-3 bg-white/10 hover:bg-white/20 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all border border-white/10"
              >
                <DollarSign size={12} />
                <span>Change Currency: {company?.currency || '$'}</span>
              </button>
            </div>
          </div>
          <div className="absolute -bottom-10 -right-10 w-40 h-40 bg-blue-600/20 rounded-full blur-3xl" />
        </div>

        <div className="bg-white dark:bg-dark-surface p-8 rounded-[40px] border border-slate-200 dark:border-dark-border shadow-sm space-y-6 transition-colors">
          <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Parameter Selection</h4>
          {viewMode === 'monthly' ? (
            <input 
              type="month" 
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full p-4 bg-slate-100/50 dark:bg-dark-bg border border-slate-200 dark:border-dark-border rounded-2xl font-black text-xs uppercase tracking-widest outline-none focus:ring-2 focus:ring-blue-500 transition-all text-slate-900 dark:text-white"
            />
          ) : (
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="w-full p-4 bg-slate-100/50 dark:bg-dark-bg border border-slate-200 dark:border-dark-border rounded-2xl font-black text-xs uppercase tracking-widest outline-none focus:ring-2 focus:ring-blue-500 transition-all cursor-pointer text-slate-900 dark:text-white"
            >
              {[2024, 2025, 2026, 2027].map(y => (
                <option key={y} value={y.toString()} className="dark:bg-dark-surface">{y} Strategy</option>
              ))}
            </select>
          )}

          {viewMode === 'monthly' && (
            <button 
              disabled={loading}
              onClick={handleGeneratePayroll}
              className="w-full group flex items-center justify-between bg-slate-900 dark:bg-dark-bg text-white dark:text-white p-4 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-blue-600 dark:hover:bg-indigo-600 transition-all shadow-sm"
            >
              <span>Auto-Gen Records</span>
              <Plus size={16} />
            </button>
          )}

          <button 
            onClick={() => setShowFormatDesigner(true)}
            className="w-full group flex items-center justify-between bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 p-4 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-all shadow-sm border border-indigo-100 dark:border-indigo-500/20"
          >
            <span>Design Slip Format</span>
            <Layout size={16} />
          </button>
        </div>
      </div>

      {/* Main Content: Payroll Records */}
      <div className="flex-1 space-y-8 min-w-0">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-end gap-6">
          <div>
            <div className="inline-flex items-center space-x-2 text-[10px] font-black text-blue-500 dark:text-blue-400 uppercase tracking-widest bg-blue-50 dark:bg-blue-500/10 px-3 py-1 rounded-full border border-blue-100 dark:border-blue-500/20 mb-4 transition-colors">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
              <span>{viewMode === 'monthly' ? 'Monthly Operational' : 'Annual Strategic'} View</span>
            </div>
            <h2 className="text-4xl md:text-5xl lg:text-6xl font-black font-display text-slate-950 dark:text-white italic tracking-tighter leading-none transition-colors">
              Payroll <span className="text-blue-600 dark:text-indigo-500">Overview</span>
            </h2>
          </div>
          <button 
            onClick={() => {
              logActivity(user, 'DATA_EXPORT', `Generated financial report for ${viewMode === 'monthly' ? selectedMonth : selectedYear}`);
              toast.success('Report generation initiated');
            }}
            className="flex items-center space-x-2 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted hover:text-slate-950 dark:hover:text-white transition-colors w-fit group italic"
          >
            <Download size={16} className="group-hover:-translate-y-1 transition-transform" />
            <span>Generate Report</span>
          </button>
        </div>

        <div className="table-container shadow-xl shadow-slate-200/50 dark:shadow-none">
          {(viewMode === 'monthly' ? payroll : yearlyData).length > 0 ? (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[800px]">
                <thead className="bg-slate-100/80 dark:bg-dark-bg/80 border-b border-slate-200 dark:border-dark-border italic">
                  <tr>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em]">Employee</th>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em]">{viewMode === 'monthly' ? 'Salary Profile' : 'Yearly Base'}</th>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em]">Adjustments</th>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em]">{viewMode === 'monthly' ? 'Tax' : 'Net Total'}</th>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em]">{viewMode === 'monthly' ? 'Net Payable' : 'Cycles'}</th>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em]">Status</th>
                    <th className="px-8 py-5 text-[10px] font-black font-display text-slate-500 dark:text-dark-text-muted uppercase tracking-[0.1em] text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-dark-border">
                  {viewMode === 'monthly' ? (
                    payroll.map((rec) => (
                      <tr key={rec.id} className="group hover:bg-slate-50 dark:hover:bg-dark-bg/30 transition-colors">
                        <td className="px-8 py-6">
                          <div className="font-black text-slate-900 dark:text-white uppercase text-xs tracking-tight">{rec.employeeName}</div>
                          {rec.approvedAt && (
                            <div className="flex items-center space-x-1 mt-1">
                              <ShieldCheck size={10} className="text-emerald-500" />
                              <span className="text-[8px] font-black text-emerald-500 uppercase tracking-widest">Verified</span>
                            </div>
                          )}
                        </td>
                        <td className="px-8 py-6">
                          <div className="text-xs font-bold text-slate-600 dark:text-dark-text-muted">{company?.currency || '$'}{rec.baseSalary.toLocaleString()}</div>
                        </td>
                        <td className="px-8 py-6">
                          <button 
                            onClick={() => setAdjustingRecord(rec)}
                            className="flex items-center space-x-2 px-3 py-1.5 bg-slate-100 dark:bg-dark-bg hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all text-slate-900 dark:text-white border border-slate-200 dark:border-dark-border"
                          >
                             <span>{company?.currency || '$'}{((rec.bonus || 0) - (rec.deductions || rec.deduction || 0)).toLocaleString()} Adjust.</span>
                          </button>
                        </td>
                        <td className="px-8 py-6">
                          <div className="text-xs font-black text-rose-500 italic">-{company?.currency || '$'}{(rec.taxAmount || 0).toLocaleString()}</div>
                        </td>
                        <td className="px-8 py-6">
                          <div className="text-xs font-black text-slate-900 dark:text-white">{company?.currency || '$'}{(rec.netSalary || rec.totalAmount).toLocaleString()}</div>
                        </td>
                        <td className="px-8 py-6">
                          <div className={`inline-flex items-center px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                            rec.status === 'Paid' ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/20 shadow-sm' : 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-500/20 shadow-sm'
                          }`}>
                            {rec.status}
                          </div>
                        </td>
                        <td className="px-8 py-6 text-right whitespace-nowrap">
                          <div className="flex justify-end items-center space-x-2 opacity-0 group-hover:opacity-100 transition-opacity">
                             {!rec.approvedAt && (
                               <button
                                 onClick={() => approveRecord(rec.id)}
                                 className="p-2 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl hover:bg-emerald-600 hover:text-white transition-all border border-emerald-200 dark:border-emerald-500/20 shadow-sm"
                                 title="Verify & Approve"
                               >
                                 <ShieldCheck size={16} />
                               </button>
                             )}
                             <button
                                onClick={() => {
                                  if (!rec.approvedAt) {
                                    toast.error('Record must be approved before generating slip');
                                    return;
                                  }
                                  setViewingPayslip(rec);
                                }}
                                className={`p-2 rounded-xl border transition-all shadow-sm ${
                                  !rec.approvedAt 
                                    ? 'bg-slate-50 dark:bg-dark-bg text-slate-300 dark:text-slate-700 cursor-not-allowed border-slate-100 dark:border-dark-border' 
                                    : 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white border-blue-200 dark:border-blue-500/20'
                                }`}
                                title={rec.approvedAt ? "View Payslip" : "Awaiting Approval"}
                             >
                                <Eye size={16} />
                             </button>
                             <button 
                                onClick={() => updateStatus(rec.id, rec.status === 'Paid' ? 'Pending' : 'Paid')}
                                className={`p-2 rounded-xl border transition-all shadow-sm ${
                                  rec.status === 'Paid' ? 'bg-white dark:bg-dark-bg border-slate-200 dark:border-dark-border text-slate-400 dark:text-dark-text-muted hover:bg-slate-50' : 'bg-emerald-600 border-emerald-500 text-white shadow-lg shadow-emerald-500/20'
                                }`}
                                title={rec.status === 'Paid' ? 'Revoke Payment' : 'Mark as Paid'}
                             >
                                {rec.status === 'Paid' ? <X size={16} /> : <Check size={16} />}
                             </button>
                             <button 
                                onClick={() => deleteRecord(rec.id)}
                                className="p-2 bg-white dark:bg-dark-surface border border-slate-200 dark:border-dark-border text-slate-400 dark:text-dark-text-muted hover:text-rose-600 hover:border-rose-200 dark:hover:border-rose-500/50 rounded-xl transition-all shadow-sm"
                             >
                                <Trash2 size={16} />
                             </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    yearlyData.map((data) => (
                      <tr key={data.employeeId} className="group hover:bg-slate-50 dark:hover:bg-dark-bg/30 transition-colors">
                        <td className="px-8 py-6">
                          <div className="font-black text-slate-900 dark:text-white uppercase text-xs tracking-tight">{data.employeeName}</div>
                        </td>
                        <td className="px-8 py-6">
                          <div className="text-xs font-bold text-slate-600 dark:text-dark-text-muted">{company?.currency || '$'}{data.totalBase.toLocaleString()}</div>
                        </td>
                        <td className="px-8 py-6">
                          <div className="inline-flex items-center space-x-2 px-3 py-1.5 bg-slate-100 dark:bg-dark-bg rounded-lg text-[10px] font-black uppercase tracking-widest text-slate-900 dark:text-white border border-slate-200 dark:border-dark-border">
                             <span>{company?.currency || '$'}{(data.totalBonus - data.totalDeduction).toLocaleString()} Net Adj.</span>
                          </div>
                        </td>
                        <td className="px-8 py-6">
                          <div className="text-xs font-black text-slate-900 dark:text-white">{company?.currency || '$'}{data.totalNet.toLocaleString()}</div>
                        </td>
                        <td className="px-8 py-6 text-xs text-slate-500 dark:text-dark-text-muted font-bold uppercase tracking-widest">
                          {data.months.length} Months
                        </td>
                        <td className="px-8 py-6 text-right whitespace-nowrap">
                          <button 
                            onClick={() => setShowBreakdown(data.employeeId)}
                            className="bg-slate-900 dark:bg-indigo-600 text-white text-[10px] font-black uppercase tracking-[0.2em] px-4 py-2.5 rounded-xl hover:bg-blue-600 dark:hover:bg-indigo-700 transition-all flex items-center space-x-2 ml-auto shadow-lg shadow-slate-900/10 dark:shadow-none"
                          >
                             <span>Breakdown</span>
                             <BarChart3 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-center py-40">
               <div className="w-20 h-20 bg-slate-100 dark:bg-dark-bg rounded-3xl flex items-center justify-center mx-auto mb-6 text-slate-400 dark:text-slate-700 border border-slate-200 dark:border-dark-border transition-colors">
                  <Wallet size={36} />
               </div>
               <h4 className="text-slate-950 dark:text-white font-black italic text-xl tracking-tight">No Records Initialized</h4>
               <p className="text-slate-500 dark:text-dark-text-muted text-[10px] font-black uppercase tracking-[0.2em] mt-2 opacity-60">
                 {viewMode === 'monthly' ? 'Use Auto-Gen to create monthly payroll cycles.' : `No data found for the year ${selectedYear}.`}
               </p>
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {adjustingRecord && (
          <DetailAdjustmentModal 
            record={adjustingRecord} 
            company={company}
            onClose={() => setAdjustingRecord(null)} 
            onSave={async (updates) => {
              await updateAmount(adjustingRecord.id, updates);
              setAdjustingRecord(null);
            }}
          />
        )}
        
        {viewingPayslip && (
          <PayslipModal
            record={viewingPayslip}
            company={company}
            employees={employees}
            format={slipFormat}
            user={user}
            onClose={() => setViewingPayslip(null)}
          />
        )}

        {showFormatDesigner && (
          <SlipFormatDesigner
            companyId={user.companyId}
            currentFormat={slipFormat}
            onClose={() => setShowFormatDesigner(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function PayslipModal({ record, company, employees, format: slipFormat, onClose, user }: { 
  record: PayrollRecord, 
  company: Company | null, 
  employees: UserProfile[],
  format: SalarySlipFormat | null,
  onClose: () => void,
  user: UserProfile
}) {
  const payslipRef = React.useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);

  const employee = employees.find(e => e.uid === record.employeeId);

  const sendEmail = async () => {
    if (!employee?.email) {
      toast.error('Employee email not found');
      return;
    }

    setSendingEmail(true);
    try {
      const response = await fetch('/api/payroll/send-payslip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: employee.email,
          employeeName: record.employeeName,
          month: record.month,
          details: record,
          currency: company?.currency || '$',
        }),
      });

      if (!response.ok) throw new Error('Failed to send payslip');

      toast.success(`Payslip sent to ${employee.email}`);
    } catch (error) {
      toast.error('Failed to dispatch payslip email.');
    } finally {
      setSendingEmail(false);
    }
  };

  const downloadDOC = () => {
    if (!payslipRef.current) return;
    const content = payslipRef.current.innerHTML;
    const header = "<html xmlns:o='urn:schemas-microsoft-com:office:office' "+
            "xmlns:w='urn:schemas-microsoft-com:office:word' "+
            "xmlns='http://www.w3.org/TR/REC-html40'>"+
            "<head><meta charset='utf-8'><title>Payslip</title></head><body>";
    const footer = "</body></html>";
    const sourceHTML = header+content+footer;
    
    const source = 'data:application/vnd.ms-word;charset=utf-8,' + encodeURIComponent(sourceHTML);
    const fileDownload = document.createElement("a");
    document.body.appendChild(fileDownload);
    fileDownload.href = source;
    fileDownload.download = `payslip-${record.employeeName.replace(/\s+/g, '-').toLowerCase()}-${record.month}.doc`;
    fileDownload.click();
    document.body.removeChild(fileDownload);
    toast.success('Word document generated');
  };

  const downloadPDF = async () => {
    if (!payslipRef.current) return;
    if (!record.approvedAt && user.role !== 'admin') {
      toast.error('This payslip has not been approved for download yet.');
      return;
    }
    setDownloading(true);
    try {
      // Use hidden clone strategy for better high-DPI scaling
      const canvas = await html2canvas(payslipRef.current, {
        scale: 2, // 2 is usually enough and more stable than 3
        useCORS: true,
        allowTaint: true,
        logging: false,
        backgroundColor: '#ffffff'
      });
      
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4',
      });
      
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
      
      pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight, undefined, 'FAST');
      pdf.save(`payslip-${record.employeeName.replace(/\s+/g, '-').toLowerCase()}-${record.month}.pdf`);
      toast.success('Professional PDF generated');
    } catch (error) {
      console.error('PDF Generation Error:', error);
      toast.error('Failed to generate PDF. Check console for logs.');
    } finally {
      setDownloading(false);
    }
  };

  const downloadDoc = () => {
    if (!payslipRef.current) return;
    if (!record.approvedAt && user.role !== 'admin') {
      toast.error('This payslip has not been approved for download yet.');
      return;
    }
    
    const header = "<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'><title>Salary Slip</title></head><body>";
    const footer = "</body></html>";
    const sourceHTML = header + payslipRef.current.innerHTML + footer;
    
    const source = 'data:application/vnd.ms-word;charset=utf-8,' + encodeURIComponent(sourceHTML);
    const fileDownload = document.createElement("a");
    document.body.appendChild(fileDownload);
    fileDownload.href = source;
    fileDownload.download = `payslip-${record.employeeName.replace(/\s+/g, '-').toLowerCase()}-${record.month}.doc`;
    fileDownload.click();
    document.body.removeChild(fileDownload);
    toast.success('Word document generated');
  };

  const title = slipFormat?.title || 'Salary Slip';
  const primaryColor = slipFormat?.primaryColor || '#2563eb';
  const formatMonth = format(parseISO(record.month + '-01'), 'MMMM yyyy');

  return (
    <div className="fixed inset-0 z-[101] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/80 backdrop-blur-xl"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 40 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 40 }}
        className="relative bg-white dark:bg-dark-surface w-full max-w-2xl max-h-[90vh] rounded-[40px] shadow-2xl overflow-hidden border border-slate-200 dark:border-dark-border flex flex-col"
      >
        <div className="p-10 overflow-y-auto custom-scrollbar flex-1">
          {/* Document Content to Capture */}
          <div ref={payslipRef} className="p-8 bg-white dark:bg-dark-surface text-slate-950 dark:text-white" style={{ fontFamily: 'Inter, sans-serif' }}>
            <div className="text-center border-b-2 border-slate-900 dark:border-white pb-6 mb-8">
              <h1 className="text-3xl font-black uppercase tracking-tighter" style={{ color: primaryColor }}>
                {company?.name || 'Nexvoura Agency'}
              </h1>
              {slipFormat?.showCompanyAddress !== false && company?.address && (
                <p className="text-[10px] font-bold text-slate-500 mt-1 uppercase tracking-widest">{company.address}</p>
              )}
              <div className="mt-4 py-1 bg-slate-900 dark:bg-white inline-block px-10 rounded-full">
                <p className="text-[11px] font-black text-white dark:text-slate-950 uppercase tracking-[0.3em] font-display italic">
                  Salary Slip for {formatMonth}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-8 mb-8 text-[11px]">
              <div className="space-y-2">
                <div className="flex"><span className="w-24 font-black">Name</span>: <span>{record.employeeName}</span></div>
                <div className="flex"><span className="w-24 font-black">Emp. No</span>: <span>{employee?.memberId || record.employeeId.slice(-8).toUpperCase()}</span></div>
                <div className="flex"><span className="w-24 font-black">Designation</span>: <span>{employee?.role === 'manager' ? 'Account Manager' : (employee?.role === 'team_lead' ? 'Creative Lead' : (employee?.role === 'admin' ? 'System Admin' : 'Team Member'))}</span></div>
                <div className="flex"><span className="w-24 font-black">Department</span>: <span>{employee?.department || 'Operations'}</span></div>
              </div>
              <div className="space-y-2 text-right sm:text-left">
                <div className="flex"><span className="w-24 font-black">Bank Name</span>: <span>{employee?.bankDetails?.bankName || 'HDFC Bank'}</span></div>
                <div className="flex"><span className="w-24 font-black">A/c No.</span>: <span>{employee?.bankDetails?.accountNumber || 'XXXXXXXX4291'}</span></div>
                <div className="flex"><span className="w-24 font-black">Month/Year</span>: <span>{formatMonth}</span></div>
                <div className="flex"><span className="w-24 font-black">Status</span>: <span className="uppercase text-emerald-600 font-black italic">{record.status}</span></div>
              </div>
            </div>

            <div className="border border-slate-900 dark:border-white rounded-2xl overflow-hidden mb-6">
              <div className="grid grid-cols-2 border-b border-slate-900 dark:border-white bg-slate-50 dark:bg-dark-bg/50">
                <div className="p-3 font-black uppercase text-[10px] tracking-widest border-r border-slate-900 dark:border-white">Earnings</div>
                <div className="p-3 font-black uppercase text-[10px] tracking-widest">Deductions</div>
              </div>
              <div className="grid grid-cols-2 text-[10px]">
                <div className="p-4 border-r border-slate-900 dark:border-white space-y-3">
                  <div className="flex justify-between"><span>Basic Salary</span><span className="font-bold">{company?.currency || '$'}{record.baseSalary.toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>House Rent Allowances</span><span className="font-bold">{company?.currency || '$'}{(record.hra || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>Conveyance Allowances</span><span className="font-bold">{company?.currency || '$'}{(record.conveyance || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>Medical Allowances</span><span className="font-bold">{company?.currency || '$'}{(record.medical || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>Special Allowances</span><span className="font-bold">{company?.currency || '$'}{(record.specialAllowance || 0).toLocaleString()}</span></div>
                  {record.bonus ? <div className="flex justify-between text-emerald-600"><span>Bonus</span><span className="font-bold">+{company?.currency || '$'}{record.bonus.toLocaleString()}</span></div> : null}
                </div>
                <div className="p-4 space-y-3">
                  <div className="flex justify-between"><span>EPF</span><span className="font-bold">{company?.currency || '$'}{(record.epf || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>Health Insurance</span><span className="font-bold">{company?.currency || '$'}{(record.healthInsurance || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>Professional Tax</span><span className="font-bold">{company?.currency || '$'}{(record.professionalTax || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span>TDS</span><span className="font-bold">{company?.currency || '$'}{(record.tds || 0).toLocaleString()}</span></div>
                  {record.taxAmount ? <div className="flex justify-between text-rose-500"><span>Income Tax</span><span className="font-bold">-{company?.currency || '$'}{record.taxAmount.toLocaleString()}</span></div> : null}
                  {(record.deductions || record.otherDeductions) ? <div className="flex justify-between text-rose-500"><span>Other Deductions</span><span className="font-bold">-{company?.currency || '$'}{(record.deductions || record.otherDeductions || 0).toLocaleString()}</span></div> : null}
                </div>
              </div>
              <div className="grid grid-cols-2 border-t border-slate-900 dark:border-white bg-slate-50 dark:bg-dark-bg/50">
                <div className="p-3 border-r border-slate-900 dark:border-white flex justify-between">
                  <span className="font-black uppercase text-[10px]">Gross Salary</span>
                  <span className="font-black text-xs italic tracking-tighter" style={{ color: primaryColor }}>{company?.currency || '$'}{(record.grossSalary || record.totalAmount || 0).toLocaleString()}</span>
                </div>
                <div className="p-3 flex justify-between">
                  <span className="font-black uppercase text-[10px]">Total Deductions</span>
                  <span className="font-black text-xs italic tracking-tighter text-rose-500">{company?.currency || '$'}{(record.totalDeductions || 0).toLocaleString()}</span>
                </div>
              </div>
            </div>

            <div className="bg-slate-950 p-6 rounded-2xl flex justify-between items-center text-white mb-6">
              <div className="flex items-center space-x-6">
                 {slipFormat?.showQRCode !== false && (
                    <div className="bg-white p-1 rounded-lg">
                      <QRCodeSVG 
                        value={JSON.stringify({
                          id: record.id,
                          emp: record.employeeName,
                          net: record.netSalary,
                          month: record.month
                        })} 
                        size={48}
                        level="H"
                        fgColor={primaryColor}
                      />
                    </div>
                 )}
                 <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Net Pay</p>
                    <p className="text-2xl font-black font-display italic tracking-tight text-blue-400">{company?.currency || '$'}{record.netSalary.toLocaleString()}</p>
                 </div>
              </div>
              <div className="text-right">
                <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Neural Verification</p>
                <p className="text-[9px] font-bold italic text-slate-500">Document Hash: {record.id.slice(0, 12)}</p>
              </div>
            </div>

            <div className="mb-10">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1">Amount in Words:</p>
              <p className="text-xs font-black italic uppercase text-slate-900 dark:text-white border-b border-dashed border-slate-300 dark:border-dark-border pb-1">
                {numberToWords(record.netSalary)}
              </p>
            </div>

            <div className="flex justify-between items-end mt-12">
               <div className="text-center w-40">
                  <div className="h-0.5 bg-slate-950 dark:bg-white mb-2" />
                  <p className="text-[9px] font-black uppercase italic">Employee Signature</p>
               </div>
               <div className="text-center w-40">
                  <div className="h-0.5 bg-slate-950 dark:bg-white mb-2" />
                  <p className="text-[9px] font-black uppercase italic">Authorized Signature</p>
               </div>
            </div>

            {slipFormat?.footerText && (
              <p className="text-center text-[8px] font-black uppercase tracking-[0.2em] mt-8 text-slate-400 italic">
                {slipFormat.footerText}
              </p>
            )}
          </div>
        </div>

        <div className="p-8 border-t border-slate-100 dark:border-dark-border flex justify-end space-x-3 bg-slate-50/50 dark:bg-dark-bg/50 transition-colors">
          <button 
            onClick={onClose}
            className="px-6 py-3 text-xs font-black uppercase tracking-widest text-slate-400 dark:text-dark-text-muted hover:text-slate-600 dark:hover:text-white transition-colors"
          >
            Close
          </button>
          <button 
            disabled={downloading || sendingEmail}
            onClick={downloadPDF}
            className="px-6 py-3 text-xs font-black uppercase tracking-widest text-slate-600 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all border border-slate-200 dark:border-dark-border"
          >
            <Download size={16} className="inline mr-2" />
            PDF
          </button>
          <button 
            disabled={downloading || sendingEmail}
            onClick={downloadDOC}
            className="px-6 py-3 text-xs font-black uppercase tracking-widest text-slate-600 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all border border-slate-200 dark:border-dark-border"
          >
            <Download size={16} className="inline mr-2" />
            DOC
          </button>
          <button 
            disabled={downloading || sendingEmail}
            onClick={sendEmail}
            className="saas-button-primary flex items-center space-x-2 px-8 py-3 text-xs font-black uppercase tracking-widest shadow-xl shadow-indigo-500/20"
          >
            {sendingEmail ? (
              <Clock className="animate-spin" size={16} />
            ) : (
              <Mail size={16} />
            )}
            <span>{sendingEmail ? 'Dispatching...' : 'Send via Email'}</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function YearlyBreakdownModal({ employeeId, employeeName, year, records, company, onClose }: {
  employeeId: string,
  employeeName: string,
  year: string,
  records: PayrollRecord[],
  company: Company | null,
  onClose: () => void
}) {
  const sortedRecords = [...records].sort((a, b) => a.month.localeCompare(b.month));

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-md"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 40 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 40 }}
        className="relative bg-white dark:bg-dark-surface w-full max-w-4xl max-h-[90vh] rounded-[40px] shadow-2xl overflow-hidden border border-slate-100 dark:border-dark-border flex flex-col transition-colors text-slate-950 dark:text-white"
      >
        <div className="p-10 flex-shrink-0 border-b border-slate-200 dark:border-dark-border">
          <div className="flex justify-between items-start">
            <div>
              <div className="inline-flex items-center space-x-2 text-[10px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-widest bg-blue-50 dark:bg-blue-500/10 px-3 py-1 rounded-full border border-blue-200 dark:border-blue-500/20 mb-2 transition-colors italic">
                Annual Breakdown
              </div>
              <h2 className="text-4xl font-black font-display italic tracking-tight text-slate-950 dark:text-white leading-none">
                {employeeName}
              </h2>
              <p className="text-slate-500 dark:text-dark-text-muted text-[10px] font-black uppercase tracking-[0.2em] mt-1 italic">
                Fiscal Performance Strategy • {year}
              </p>
            </div>
            <button onClick={onClose} className="p-3 hover:bg-slate-100 dark:hover:bg-dark-bg rounded-2xl text-slate-400 dark:text-dark-text-muted transition-colors border border-transparent hover:border-slate-200">
              <X size={24} />
            </button>
          </div>
        </div>

        <div className="p-10 overflow-y-auto custom-scrollbar flex-1 bg-slate-100/30 dark:bg-dark-bg/30">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-10">
            <div className="bg-white dark:bg-dark-surface p-6 rounded-3xl border border-slate-200 dark:border-dark-border shadow-sm transition-colors">
              <PieChart size={20} className="text-blue-600 dark:text-blue-400 mb-4" />
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted mb-1">Total Salary</p>
              <p className="text-2xl font-black font-display text-slate-900 dark:text-white">{company?.currency || '$'}{records.reduce((s, r) => s+r.baseSalary, 0).toLocaleString()}</p>
            </div>
            <div className="bg-white dark:bg-dark-surface p-6 rounded-3xl border border-slate-200 dark:border-dark-border shadow-sm transition-colors">
              <TrendingUp size={20} className="text-emerald-600 dark:text-emerald-400 mb-4" />
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted mb-1">Total Bonuses</p>
              <p className="text-2xl font-black font-display text-emerald-600 dark:text-emerald-400">{company?.currency || '$'}{records.reduce((s, r) => s+(r.bonus || 0), 0).toLocaleString()}</p>
            </div>
            <div className="bg-white dark:bg-dark-surface p-6 rounded-3xl border border-slate-200 dark:border-dark-border shadow-sm transition-colors">
              <BarChart3 size={20} className="text-rose-600 dark:text-rose-400 mb-4" />
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted mb-1">Total Deductions</p>
              <p className="text-2xl font-black font-display text-rose-600 dark:text-rose-400">-{company?.currency || '$'}{records.reduce((s, r) => s+(r.deductions || r.deduction || 0), 0).toLocaleString()}</p>
            </div>
            <div className="bg-white dark:bg-dark-surface p-6 rounded-3xl border border-slate-200 dark:border-dark-border shadow-sm transition-colors">
              <Shield size={20} className="text-orange-600 dark:text-orange-400 mb-4" />
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted mb-1">Total Tax</p>
              <p className="text-2xl font-black font-display text-orange-600 dark:text-orange-400">-{company?.currency || '$'}{records.reduce((s, r) => s+(r.taxAmount || 0), 0).toLocaleString()}</p>
            </div>
          </div>

          <div className="bg-white dark:bg-dark-surface rounded-[32px] border border-slate-200 dark:border-dark-border overflow-hidden shadow-sm transition-colors">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-slate-100/50 dark:bg-dark-bg/50 border-b border-slate-200 dark:border-dark-border transition-colors italic">
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Month</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Gross</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Bonus</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Tax</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Net Payable</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-dark-border">
                {sortedRecords.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/20 dark:hover:bg-dark-bg/20 transition-colors">
                    <td className="px-6 py-4 text-xs font-black text-slate-950 dark:text-white uppercase tracking-tight">{format(parseISO(r.month + '-01'), 'MMMM')}</td>
                    <td className="px-6 py-4 text-xs font-bold text-slate-900 dark:text-dark-text-muted">{company?.currency || '$'}{r.baseSalary.toLocaleString()}</td>
                    <td className="px-6 py-4 text-xs font-bold text-emerald-600 dark:text-emerald-400">+{company?.currency || '$'}{(r.bonus || 0).toLocaleString()}</td>
                    <td className="px-6 py-4 text-xs font-bold text-orange-600 dark:text-orange-400">-{company?.currency || '$'}{(r.taxAmount || 0).toLocaleString()}</td>
                    <td className="px-6 py-4 text-xs font-black text-blue-600 dark:text-indigo-400 italic">{company?.currency || '$'}{(r.netSalary || r.totalAmount).toLocaleString()}</td>
                    <td className="px-6 py-4">
                      <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${
                        r.status === 'Paid' ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-500' : 'bg-amber-50 dark:bg-amber-500/10 text-amber-500'
                      }`}>
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function DetailAdjustmentModal({ record, company, onClose, onSave }: { 
  record: PayrollRecord, 
  company: Company | null,
  onClose: () => void, 
  onSave: (updates: Partial<PayrollRecord>) => void 
}) {
  const [data, setData] = useState<Partial<PayrollRecord>>({
    baseSalary: record.baseSalary,
    hra: record.hra || 0,
    conveyance: record.conveyance || 0,
    medical: record.medical || 0,
    specialAllowance: record.specialAllowance || 0,
    bonus: record.bonus || 0,
    epf: record.epf || 0,
    healthInsurance: record.healthInsurance || 0,
    professionalTax: record.professionalTax || 0,
    tds: record.tds || 0,
    otherDeductions: record.otherDeductions || record.deductions || record.deduction || 0
  });

  const gross = (data.baseSalary || 0) + (data.bonus || 0) + (data.hra || 0) + (data.conveyance || 0) + (data.medical || 0) + (data.specialAllowance || 0);
  const deductionsTotal = (data.epf || 0) + (data.healthInsurance || 0) + (data.professionalTax || 0) + (data.tds || 0) + (data.otherDeductions || 0);
  const net = gross - deductionsTotal;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-md"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative bg-white dark:bg-dark-surface w-full max-w-2xl rounded-[40px] shadow-2xl overflow-hidden border border-slate-100 dark:border-dark-border flex flex-col max-h-[90vh]"
      >
        <div className="p-8 border-b border-slate-100 dark:border-dark-border flex justify-between items-center transition-colors bg-slate-50 dark:bg-dark-bg/50">
          <div>
            <h2 className="text-2xl font-black font-display italic tracking-tight text-slate-900 dark:text-white">Payroll Matrix Adjuster</h2>
            <p className="text-slate-500 dark:text-dark-text-muted text-[10px] font-black uppercase tracking-[0.2em] mt-1 italic">{record.employeeName} • {record.month}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-slate-200 dark:hover:bg-dark-bg rounded-xl text-slate-400 transition-colors">
            <X size={24} />
          </button>
        </div>

        <div className="p-8 overflow-y-auto custom-scrollbar space-y-10 flex-1">
          <div className="space-y-6">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400 border-b border-emerald-100 dark:border-emerald-900 pb-2 italic">Earnings Structure</h3>
            <div className="grid grid-cols-2 gap-6">
              {[
                { label: 'Base Salary', key: 'baseSalary' },
                { label: 'HRA', key: 'hra' },
                { label: 'Conveyance', key: 'conveyance' },
                { label: 'Medical Allowance', key: 'medical' },
                { label: 'Special Allowance', key: 'specialAllowance' },
                { label: 'Performance Bonus', key: 'bonus' },
              ].map((field) => (
                <div key={field.key} className="space-y-2">
                  <label className="text-[9px] font-black uppercase tracking-widest text-slate-500 italic px-1">{field.label}</label>
                  <div className="relative">
                    <DollarSign size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input 
                      type="number"
                      value={data[field.key as keyof typeof data] as number}
                      onChange={(e) => setData({ ...data, [field.key]: Number(e.target.value) })}
                      className="w-full pl-8 pr-4 py-3 bg-slate-100/50 dark:bg-dark-bg border border-slate-200 dark:border-dark-border rounded-xl font-bold text-xs outline-none focus:ring-2 focus:ring-blue-500 transition-all text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-6">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-rose-600 dark:text-rose-400 border-b border-rose-100 dark:border-rose-900 pb-2 italic">Deduction Protocol</h3>
            <div className="grid grid-cols-2 gap-6">
              {[
                { label: 'EPF', key: 'epf' },
                { label: 'Health Insurance', key: 'healthInsurance' },
                { label: 'Professional Tax', key: 'professionalTax' },
                { label: 'TDS (Direct Tax)', key: 'tds' },
                { label: 'Other Deductions', key: 'otherDeductions' },
              ].map((field) => (
                <div key={field.key} className="space-y-2">
                  <label className="text-[9px] font-black uppercase tracking-widest text-slate-500 italic px-1">{field.label}</label>
                  <div className="relative">
                    <DollarSign size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input 
                      type="number"
                      value={data[field.key as keyof typeof data] as number}
                      onChange={(e) => setData({ ...data, [field.key]: Number(e.target.value) })}
                      className="w-full pl-8 pr-4 py-3 bg-slate-100/50 dark:bg-dark-bg border border-slate-200 dark:border-dark-border rounded-xl font-bold text-xs outline-none focus:ring-2 focus:ring-rose-500 transition-all text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="p-8 border-t border-slate-100 dark:border-dark-border bg-slate-50 dark:bg-dark-bg transition-colors flex justify-between items-center">
          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Net Disbursement</p>
            <h3 className="text-2xl font-black font-display italic tracking-tight text-blue-600 dark:text-blue-400 leading-none">
              {company?.currency || '$'}{net.toLocaleString()}
            </h3>
          </div>
          <button 
            onClick={() => onSave(data)}
            className="saas-button-primary px-10 py-4 text-[10px] font-black uppercase tracking-widest shadow-xl shadow-blue-500/10 flex items-center gap-2"
          >
            <ShieldCheck size={16} />
            Commit Changes
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function SlipFormatDesigner({ companyId, currentFormat, onClose }: {
  companyId: string,
  currentFormat: SalarySlipFormat | null,
  onClose: () => void
}) {
  const [format, setFormat] = useState<Partial<SalarySlipFormat>>(
    currentFormat || {
      companyId,
      title: 'Monthly Salary Statement',
      showLogo: true,
      showCompanyAddress: true,
      showEmployeeId: true,
      showDepartment: true,
      showBankDetails: true,
      showGovernmentId: true,
      showTaxId: true,
      footerText: 'This is a computer-generated payslip and does not require a signature.',
      primaryColor: '#2563eb'
    }
  );

  const handleSave = async () => {
    try {
      if (currentFormat?.id) {
        await updateDoc(doc(db, 'salary_slip_formats', currentFormat.id), {
          ...format,
          updatedAt: new Date().toISOString()
        });
      } else {
        await addDoc(collection(db, 'salary_slip_formats'), {
          ...format,
          companyId,
          updatedAt: new Date().toISOString()
        });
      }
      toast.success('Salary slip format updated successfully');
      onClose();
    } catch (error) {
      toast.error('Failed to save format');
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/40 backdrop-blur-sm"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative bg-white dark:bg-dark-surface w-full max-w-2xl rounded-[40px] shadow-2xl overflow-hidden border border-slate-100 dark:border-dark-border flex flex-col max-h-[90vh]"
      >
        <div className="p-8 border-b border-slate-100 dark:border-dark-border flex justify-between items-center bg-slate-50 dark:bg-dark-bg/50 transition-colors">
          <div>
            <h2 className="text-2xl font-black italic uppercase tracking-tighter text-slate-950 dark:text-white">Format Designer</h2>
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mt-1 italic">Customize corporate financial layout</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-slate-200 dark:hover:bg-dark-bg rounded-xl text-slate-400 transition-colors">
            <X size={24} />
          </button>
        </div>

        <div className="p-8 overflow-y-auto custom-scrollbar space-y-8 flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
            <div className="space-y-4">
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted px-1 italic">Document Title</label>
              <input 
                type="text"
                value={format.title}
                onChange={(e) => setFormat({ ...format, title: e.target.value })}
                className="w-full saas-input py-4 rounded-2xl"
                placeholder="Monthly Salary Slip"
              />
            </div>
            <div className="space-y-4">
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted px-1 italic">Primary Brand Color</label>
              <div className="flex gap-4">
                <input 
                  type="color"
                  value={format.primaryColor}
                  onChange={(e) => setFormat({ ...format, primaryColor: e.target.value })}
                  className="w-16 h-14 bg-transparent border-none cursor-pointer rounded-xl overflow-hidden"
                />
                <input 
                  type="text"
                  value={format.primaryColor}
                  onChange={(e) => setFormat({ ...format, primaryColor: e.target.value })}
                  className="flex-1 saas-input font-mono uppercase"
                  placeholder="#000000"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-blue-500 italic border-b border-blue-100 dark:border-blue-500/20 pb-2">Visibility Matrix</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { label: 'Company Logo', key: 'showLogo' },
                { label: 'Company Address', key: 'showCompanyAddress' },
                { label: 'Employee ID', key: 'showEmployeeId' },
                { label: 'Department Name', key: 'showDepartment' },
                { label: 'Bank Information', key: 'showBankDetails' },
                { label: 'Government ID', key: 'showGovernmentId' },
                { label: 'Tax ID Reference', key: 'showTaxId' },
                { label: 'Show QR Code', key: 'showQRCode' },
              ].map((item) => (
                <button
                  key={item.key}
                  onClick={() => setFormat({ ...format, [item.key]: !format[item.key as keyof SalarySlipFormat] })}
                  className={`flex items-center justify-between p-4 rounded-2xl border transition-all ${
                    format[item.key as keyof SalarySlipFormat]
                      ? 'bg-blue-50 dark:bg-blue-500/10 border-blue-100 dark:border-blue-500/20 text-blue-600 dark:text-blue-400'
                      : 'bg-slate-50 dark:bg-dark-bg border-slate-200 dark:border-dark-border text-slate-400'
                  }`}
                >
                  <span className="text-[10px] font-black uppercase tracking-widest italic">{item.label}</span>
                  {format[item.key as keyof SalarySlipFormat] ? <Check size={16} /> : <div className="w-4 h-4 rounded-full border-2 border-slate-200 dark:border-dark-border" />}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-dark-text-muted px-1 italic">Footer Disclaimer / Note</label>
            <textarea
              value={format.footerText}
              onChange={(e) => setFormat({ ...format, footerText: e.target.value })}
              className="w-full saas-input py-4 rounded-3xl min-h-[100px] resize-none"
              placeholder="Legal disclaimer or company note..."
            />
          </div>
        </div>

        <div className="p-8 border-t border-slate-100 dark:border-dark-border bg-slate-50/50 dark:bg-dark-bg transition-colors flex justify-end gap-3">
          <button 
            onClick={onClose}
            className="px-8 py-4 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-slate-950 transition-colors"
          >
            Cancel
          </button>
          <button 
            onClick={handleSave}
            className="saas-button-primary px-10 py-4 text-[10px] font-black uppercase tracking-widest shadow-xl shadow-blue-500/10 flex items-center gap-2"
          >
            <ShieldCheck size={16} />
            Commit Configuration
          </button>
        </div>
      </motion.div>
    </div>
  );
}
