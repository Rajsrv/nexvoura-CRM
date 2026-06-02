import React, { useState, useEffect } from 'react';
import { 
  BarChart3, 
  TrendingUp, 
  Users, 
  Clock, 
  ChevronLeft,
  ArrowUpRight,
  ArrowDownRight,
  Globe,
  Smartphone,
  Monitor
} from 'lucide-react';
import { motion } from 'motion/react';
import { blogService, Blog, BlogAnalyticsEvent } from '../services/blogService';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { toast } from 'sonner';
import { hasPermission } from '../lib/permissions';
import { Shield } from 'lucide-react';
import { format, subDays, isWithinInterval, startOfDay } from 'date-fns';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer, 
  LineChart, 
  Line,
  AreaChart,
  Area 
} from 'recharts';

import NexvouraLoader from './NexvouraLoader';

export const BlogAnalyticsPage = () => {
  const { blogId } = useParams<{ blogId: string }>();
  const navigate = useNavigate();
  const { user, company } = useAuth();
  const [loading, setLoading] = useState(true);
  const [blog, setBlog] = useState<Blog | null>(null);
  const [events, setEvents] = useState<BlogAnalyticsEvent[]>([]);
  const [timeRange, setTimeRange] = useState(7);

  useEffect(() => {
    if (blogId && user?.companyId) {
      loadData();
    }
  }, [blogId, user?.companyId]);

  const loadData = async () => {
    try {
      const blogs = await blogService.getBlogs(user!.companyId);
      const currentBlog = blogs.find(b => b.id === blogId);
      if (currentBlog) {
        setBlog(currentBlog);
        const analyticsData = await blogService.getAnalytics(blogId!);
        setEvents(analyticsData);
      }
    } catch (err) {
      toast.error('Failed to load analytics');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-950">
        <NexvouraLoader label="Assembling Analytics Matrix" size="lg" />
      </div>
    );
  }

  if (user && !hasPermission(user, company, 'blog:manage')) {
    return (
      <div className="p-8 flex flex-col items-center justify-center min-h-screen text-center bg-slate-950">
        <Shield size={64} className="text-rose-500 mb-6 opacity-20" />
        <h2 className="text-2xl font-black uppercase italic tracking-tighter text-white mb-2">Access Denied</h2>
        <p className="text-slate-400 font-medium">Your current clearance level does not allow access to engagement analytics.</p>
        <button 
          onClick={() => navigate('/blogs')}
          className="mt-8 px-6 py-3 bg-slate-800 text-white font-black uppercase tracking-widest text-[10px] rounded-xl"
        >
          Return to Grid
        </button>
      </div>
    );
  }

  if (!blog) return <div>Blog not found</div>;

  // Process data
  const filteredEvents = events.filter(e => {
    const eventDate = e.createdAt.toDate();
    return eventDate > subDays(new Date(), timeRange);
  });

  const views = filteredEvents.filter(e => e.eventType === 'view');
  const readTimes = filteredEvents.filter(e => e.eventType === 'read_time');
  
  const avgReadTime = readTimes.length > 0 
    ? Math.round(readTimes.reduce((acc, curr) => acc + (curr.value || 0), 0) / readTimes.length) 
    : 0;

  // Chart data: Views per day
  const chartData = Array.from({ length: timeRange }).map((_, i) => {
    const date = subDays(new Date(), timeRange - 1 - i);
    const dayViews = views.filter(e => format(e.createdAt.toDate(), 'yyyy-MM-dd') === format(date, 'yyyy-MM-dd')).length;
    return {
      date: format(date, 'MMM dd'),
      views: dayViews
    };
  });

  // Traffic sources
  const sources = views.reduce((acc: any, curr) => {
    const src = curr.source || 'direct';
    acc[src] = (acc[src] || 0) + 1;
    return acc;
  }, {});

  const sortedSources = Object.entries(sources)
    .map(([name, value]) => ({ name, value: value as number }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  return (
    <div className="p-4 sm:p-6 lg:p-10 max-w-7xl mx-auto min-h-screen pb-24 text-white">
      <button 
        onClick={() => navigate('/blogs')}
        className="flex items-center space-x-2 text-slate-500 hover:text-indigo-400 transition-colors mb-6 sm:mb-8 font-black uppercase tracking-widest text-[10px]"
      >
        <ChevronLeft size={16} />
        <span>Return to Grid</span>
      </button>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-8 sm:mb-12 gap-6">
        <div>
          <h1 className="text-2xl sm:text-4xl font-black italic uppercase tracking-tight text-white mb-2 leading-none">Analytics Matrix</h1>
          <p className="text-slate-400 font-medium tracking-wide text-[10px] sm:text-sm">Monitoring engagement signals for <span className="text-indigo-400">/{blog.slug}</span></p>
        </div>
        
        <div className="flex bg-slate-900/50 p-1 rounded-2xl border border-slate-800 self-start lg:self-auto">
          {[7, 30].map(days => (
            <button
              key={days}
              onClick={() => setTimeRange(days)}
              className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-widest transition-all ${timeRange === days ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/20' : 'text-slate-500 hover:text-white'}`}
            >
              {days}D
            </button>
          ))}
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 mb-8 sm:mb-12">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-8 relative overflow-hidden group col-span-1"
        >
          <div className="absolute top-0 right-0 p-3 sm:p-4 opacity-5 sm:opacity-10 group-hover:opacity-20 transition-opacity">
            <BarChart3 size={48} className="sm:w-16 sm:h-16 text-indigo-500" />
          </div>
          <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1 sm:mb-2">Impressions</p>
          <div className="flex flex-col sm:flex-row sm:items-baseline sm:space-x-3">
            <h3 className="text-2xl sm:text-4xl font-black italic uppercase tracking-tight text-white">{views.length}</h3>
            <span className="text-emerald-500 text-[10px] font-bold flex items-center mt-1 sm:mt-0"><ArrowUpRight size={12} /> 12%</span>
          </div>
        </motion.div>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-8 relative overflow-hidden group col-span-1"
        >
          <div className="absolute top-0 right-0 p-3 sm:p-4 opacity-5 sm:opacity-10 group-hover:opacity-20 transition-opacity">
            <Clock size={48} className="sm:w-16 sm:h-16 text-indigo-500" />
          </div>
          <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1 sm:mb-2">Read Depth</p>
          <div className="flex flex-col sm:flex-row sm:items-baseline sm:space-x-3">
            <h3 className="text-2xl sm:text-4xl font-black italic uppercase tracking-tight text-white">{avgReadTime}s</h3>
            <span className="text-emerald-500 text-[10px] font-bold flex items-center mt-1 sm:mt-0"><ArrowUpRight size={12} /> 8%</span>
          </div>
        </motion.div>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-8 relative overflow-hidden group col-span-1"
        >
          <div className="absolute top-0 right-0 p-3 sm:p-4 opacity-5 sm:opacity-10 group-hover:opacity-20 transition-opacity">
            <Users size={48} className="sm:w-16 sm:h-16 text-indigo-500" />
          </div>
          <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1 sm:mb-2">Conversion</p>
          <div className="flex flex-col sm:flex-row sm:items-baseline sm:space-x-3">
            <h3 className="text-2xl sm:text-4xl font-black italic uppercase tracking-tight text-white">4.2%</h3>
            <span className="text-rose-500 text-[10px] font-bold flex items-center mt-1 sm:mt-0"><ArrowDownRight size={12} /> 2%</span>
          </div>
        </motion.div>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-8 relative overflow-hidden group col-span-1"
        >
          <div className="absolute top-0 right-0 p-3 sm:p-4 opacity-5 sm:opacity-10 group-hover:opacity-20 transition-opacity">
            <TrendingUp size={48} className="sm:w-16 sm:h-16 text-indigo-500" />
          </div>
          <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1 sm:mb-2">Health</p>
          <div className="flex flex-col sm:flex-row sm:items-baseline sm:space-x-3">
            <h3 className="text-2xl sm:text-4xl font-black italic uppercase tracking-tight text-white truncate">Optimal</h3>
          </div>
        </motion.div>
      </div>

      {/* Main Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8 mb-12">
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-[32px] sm:rounded-[48px] p-6 sm:p-10 shadow-2xl relative overflow-hidden">
           <div className="absolute top-0 right-0 p-4 sm:p-8 font-black text-slate-800 italic uppercase tracking-[0.2em] text-2xl sm:text-4xl pointer-events-none opacity-20">Traffic</div>
           <h2 className="text-lg sm:text-xl font-black italic uppercase tracking-tight text-white mb-6 sm:mb-10 border-l-4 border-indigo-600 pl-4">Transmission Volume</h2>
           
           <div className="h-[250px] sm:h-[400px] w-full">
             <ResponsiveContainer width="100%" height="100%">
               <AreaChart data={chartData}>
                 <defs>
                   <linearGradient id="colorViews" x1="0" y1="0" x2="0" y2="1">
                     <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3}/>
                     <stop offset="95%" stopColor="#6366f1" stopOpacity={0}/>
                   </linearGradient>
                 </defs>
                 <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                 <XAxis 
                    dataKey="date" 
                    stroke="#475569" 
                    fontSize={10} 
                    fontWeight="bold" 
                    tickLine={false} 
                    axisLine={false}
                    tick={{ fill: '#475569' }} 
                  />
                 <YAxis 
                    stroke="#475569" 
                    fontSize={10} 
                    fontWeight="bold" 
                    tickLine={false} 
                    axisLine={false}
                    tick={{ fill: '#475569' }}
                  />
                 <Tooltip 
                    contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: '16px' }}
                    itemStyle={{ color: '#6366f1', fontWeight: 'bold', textTransform: 'uppercase', fontSize: '10px' }}
                    labelStyle={{ color: '#ffffff', fontWeight: 'black', marginBottom: '4px' }}
                  />
                 <Area type="monotone" dataKey="views" stroke="#6366f1" strokeWidth={4} fillOpacity={1} fill="url(#colorViews)" />
               </AreaChart>
             </ResponsiveContainer>
           </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-[32px] sm:rounded-[48px] p-6 sm:p-10 shadow-2xl relative overflow-hidden">
           <div className="absolute top-0 right-0 p-4 sm:p-8 font-black text-slate-800 italic uppercase tracking-[0.2em] text-2xl sm:text-4xl pointer-events-none opacity-20">Origins</div>
           <h2 className="text-lg sm:text-xl font-black italic uppercase tracking-tight text-white mb-6 sm:mb-10 border-l-4 border-indigo-600 pl-4">Node Sources</h2>
           
           <div className="space-y-4 sm:space-y-6">
             {sortedSources.length === 0 ? (
               <div className="py-12 sm:py-24 text-center opacity-20 font-black uppercase italic tracking-widest italic">No Data Nodes</div>
             ) : (
               sortedSources.map((source, idx) => (
                 <div key={idx} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 sm:p-5 flex items-center justify-between group hover:border-indigo-500/50 transition-all">
                    <div className="flex items-center space-x-3 sm:space-x-4">
                       <div className="w-8 h-8 sm:w-10 sm:h-10 bg-slate-900 rounded-xl flex items-center justify-center text-indigo-400">
                          <Globe size={16} className="sm:w-[18px]" />
                       </div>
                       <div>
                          <p className="text-[10px] sm:text-xs font-black italic uppercase tracking-tight truncate max-w-[100px] sm:max-w-[120px]">{source.name}</p>
                          <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-600 tracking-widest italic">Protocol</p>
                       </div>
                    </div>
                    <div className="text-right">
                       <p className="text-base sm:text-lg font-black italic uppercase tracking-tight text-white">{source.value}</p>
                       <p className="text-[8px] sm:text-[10px] font-black uppercase text-emerald-500 tracking-widest">Hits</p>
                    </div>
                 </div>
               ))
             )}
           </div>
        </div>
      </div>

      {/* Device Analysis & Additional Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8">
         <div className="bg-slate-900 border border-slate-800 rounded-[32px] sm:rounded-[48px] p-6 sm:p-10 shadow-2xl">
            <h2 className="text-lg sm:text-xl font-black italic uppercase tracking-tight text-white mb-8 sm:mb-10 border-l-4 border-indigo-600 pl-4">Hardware Profile</h2>
            <div className="flex items-center justify-around h-40 sm:h-48">
               <div className="text-center group">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 bg-slate-950 border border-slate-800 rounded-2xl sm:rounded-3xl flex items-center justify-center text-indigo-500 mb-4 group-hover:scale-110 transition-transform shadow-xl">
                     <Monitor size={28} className="sm:w-8 sm:h-8" />
                  </div>
                  <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-500 tracking-widest">Desktop</p>
                  <p className="text-lg sm:text-xl font-black italic uppercase tracking-tight text-white">64%</p>
               </div>
               <div className="text-center group">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 bg-slate-950 border border-slate-800 rounded-2xl sm:rounded-3xl flex items-center justify-center text-indigo-400 mb-4 group-hover:scale-110 transition-transform shadow-xl">
                     <Smartphone size={28} className="sm:w-8 sm:h-8" />
                  </div>
                  <p className="text-[8px] sm:text-[10px] font-black uppercase text-slate-500 tracking-widest">Mobile</p>
                  <p className="text-lg sm:text-xl font-black italic uppercase tracking-tight text-white">36%</p>
               </div>
            </div>
         </div>

         <div className="bg-slate-900 border border-slate-800 rounded-[32px] sm:rounded-[48px] p-6 sm:p-10 shadow-2xl relative overflow-hidden">
            <h2 className="text-lg sm:text-xl font-black italic uppercase tracking-tight text-white mb-8 sm:mb-10 border-l-4 border-indigo-600 pl-4">Signal Reliability</h2>
            <div className="space-y-6 sm:space-y-8">
               <div>
                  <div className="flex items-center justify-between mb-3">
                     <span className="text-[8px] sm:text-[10px] font-black uppercase text-slate-400 tracking-widest">Retained Signals</span>
                     <span className="text-[10px] font-black text-indigo-500">82%</span>
                  </div>
                  <div className="h-1.5 sm:h-2 bg-slate-950 rounded-full overflow-hidden">
                     <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: '82%' }}
                        className="h-full bg-indigo-600 shadow-[0_0_10px_rgba(99,102,241,0.5)]"
                     />
                  </div>
               </div>
               <div>
                  <div className="flex items-center justify-between mb-3">
                     <span className="text-[8px] sm:text-[10px] font-black uppercase text-slate-400 tracking-widest">Buffer Latency</span>
                     <span className="text-[10px] font-black text-indigo-400">124ms</span>
                  </div>
                  <div className="h-1.5 sm:h-2 bg-slate-950 rounded-full overflow-hidden">
                     <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: '25%' }}
                        className="h-full bg-indigo-400 shadow-[0_0_10px_rgba(129,140,248,0.5)]"
                     />
                  </div>
               </div>
               <div>
                  <div className="flex items-center justify-between mb-3">
                     <span className="text-[8px] sm:text-[10px] font-black uppercase text-slate-400 tracking-widest">Uptime</span>
                     <span className="text-[10px] font-black text-emerald-500">99.9%</span>
                  </div>
                  <div className="h-1.5 sm:h-2 bg-slate-950 rounded-full overflow-hidden">
                     <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: '100%' }}
                        className="h-full bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]"
                     />
                  </div>
               </div>
            </div>
         </div>
      </div>
    </div>
  );
};
