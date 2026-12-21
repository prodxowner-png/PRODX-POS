import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Plus,
  Trash2,
  Loader2,
  LogOut,
  User as UserIcon,
  Search,
  Filter,
  Calendar,
  AlertCircle,
  Layout,
  CheckCircle,
  Clock,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import { useTasks } from '../../hooks/useTasks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { motion, AnimatePresence } from 'framer-motion';

export default function TaskManagementScreen() {
  const { tasks, loading, error, addTask, updateTaskStatus, deleteTask } = useTasks();
  const { session, logout } = useAuth();
  const { addToast } = useToast();
  const { language } = useLanguage();
  const isThai = language === 'th';

  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const handleSignOut = async () => {
    try {
      await logout();
      addToast({
        type: 'info',
        title: isThai ? 'ออกจากระบบแล้ว' : 'Signed Out',
        message: isThai ? 'เซสชันของคุณสิ้นสุดลงแล้ว' : 'Your session has ended',
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: isThai ? 'ออกจากระบบไม่สำเร็จ' : 'Sign-out Failed',
        message: err.message,
      });
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    setIsAdding(true);
    try {
      await addTask(newTitle, newDesc);
      setNewTitle('');
      setNewDesc('');
      addToast({
        type: 'success',
        title: isThai ? 'เพิ่มงานสำเร็จ' : 'Task Added',
        message: isThai ? 'บันทึกงานใหม่เรียบร้อยแล้ว' : 'Your new task has been saved',
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: isThai ? 'เพิ่มงานไม่สำเร็จ' : 'Failed to Add Task',
        message: err.message,
      });
    } finally {
      setIsAdding(false);
    }
  };

  const filteredTasks = tasks
    .filter((t) => {
      if (filter === 'active') return !t.completed;
      if (filter === 'completed') return t.completed;
      return true;
    })
    .filter((t) =>
      t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.description || '').toLowerCase().includes(searchQuery.toLowerCase())
    );

  if (!session) {
    return (
      <div className="min-h-[80dvh] flex flex-col items-center justify-center p-6 text-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-card p-8 rounded-[var(--ds-radius-2xl)] border border-border border-crisp shadow-[var(--ds-shadow-3)] space-y-8"
        >
          <div className="w-20 h-20 bg-primary/10 rounded-3xl flex items-center justify-center mx-auto text-brand-text-accent">
            <Layout className="w-10 h-10" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl font-black text-text tracking-tight">
              {isThai ? 'ระบบจัดการงาน' : 'Task Manager'}
            </h1>
            <p className="text-brand-text-secondary font-medium">
              {isThai
                ? 'กรุณาเข้าสู่ระบบ POS ก่อน เพื่อจัดการงานส่วนตัวของคุณ'
                : 'Sign in through the PRODX POS login before managing your personal tasks'}
            </p>
          </div>
          <p className="text-sm text-brand-text-secondary">{isThai ? 'ใช้หน้าล็อกอินของ PRODX POS เพื่อยืนยันตัวตน' : 'Use the PRODX POS login to authenticate.'}</p>
          <div className="flex items-center gap-2 justify-center text-[11px] text-brand-text-secondary font-mono ds-tabular-nums uppercase tracking-widest">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Enterprise Security Enabled</span>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="ds-container-workspace max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 space-y-8">
      {/* Header section */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 pb-6 border-b border-border border-crisp">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-brand-primary rounded-2xl flex items-center justify-center text-brand-primary-text shadow-lg shadow-primary/20">
            <Layout className="w-6 h-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-text tracking-tight">
              {isThai ? 'งานของฉัน' : 'My Personal Tasks'}
            </h1>
            <div className="flex items-center gap-2 text-xs text-brand-text-secondary font-medium mt-0.5">
              <UserIcon className="w-3.5 h-3.5 text-brand-text-accent" aria-hidden="true" />
              <span>{session.currentUser.email}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden md:flex flex-col items-end mr-2">
            <div className="text-[10px] font-bold text-brand-text-secondary uppercase tracking-widest leading-none mb-1">Session Data</div>
            <div className="text-[11px] font-mono ds-tabular-nums text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true"></span>
              Real-time Sync Active
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[var(--ds-touch-min)] flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-500 transition-all text-sm font-bold text-brand-text-secondary cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>{isThai ? 'ออกจากระบบ' : 'Sign Out'}</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Form & Filters */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="bg-card p-6 rounded-3xl border border-border border-crisp shadow-sm space-y-6">
            <h2 className="text-sm font-black text-brand-text-secondary uppercase tracking-widest flex items-center gap-2">
              <Plus className="w-4 h-4 text-brand-text-accent" aria-hidden="true" />
              {isThai ? 'เพิ่มงานใหม่' : 'Create New Task'}
            </h2>
            <form onSubmit={handleAddTask} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="task-new-title" className="text-xs font-bold text-brand-text-secondary ml-1">{isThai ? 'หัวข้องาน' : 'Task Title'}</label>
                <input
                  id="task-new-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={isThai ? 'จะทำอะไรดี?' : 'What needs to be done?'}
                  className="w-full min-h-[var(--ds-touch-min)] bg-background border border-border rounded-xl px-4 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta transition-all placeholder:text-brand-text-secondary"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="task-new-desc" className="text-xs font-bold text-brand-text-secondary ml-1">{isThai ? 'รายละเอียด (ระบุหรือไม่ก็ได้)' : 'Description (Optional)'}</label>
                <textarea
                  id="task-new-desc"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder={isThai ? 'โน้ตเพิ่มเติม...' : 'Add some notes...'}
                  className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta transition-all min-h-[100px] resize-none placeholder:text-brand-text-secondary"
                />
              </div>
              <button
                type="submit"
                disabled={isAdding || !newTitle.trim()}
                className="w-full min-h-[var(--ds-control-primary-min-block)] bg-cta hover:bg-cta-hover disabled:opacity-50 text-cta-text font-bold py-3.5 px-6 rounded-2xl transition-all shadow-ds-cta flex items-center justify-center gap-2 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {isAdding ? (
                  <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                ) : (
                  <>
                    <Plus className="w-5 h-5" aria-hidden="true" />
                    <span>{isThai ? 'บันทึกงาน' : 'Save Task'}</span>
                  </>
                )}
              </button>
            </form>
          </section>

          <section className="bg-card p-6 rounded-3xl border border-border border-crisp shadow-sm space-y-6">
            <h2 className="text-sm font-black text-brand-text-secondary uppercase tracking-widest flex items-center gap-2">
              <Filter className="w-4 h-4 text-brand-text-accent" aria-hidden="true" />
              {isThai ? 'ตัวกรอง' : 'Filter & Search'}
            </h2>
            <div className="space-y-4">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-brand-text-secondary" aria-hidden="true" />
                <input
                  type="text"
                  aria-label={isThai ? 'ค้นหางาน' : 'Search tasks'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isThai ? 'ค้นหางาน...' : 'Search tasks...'}
                  className="w-full min-h-[var(--ds-touch-min)] bg-background border border-border rounded-xl pl-10 pr-4 py-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['all', 'active', 'completed'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={`min-h-[var(--ds-touch-min)] py-2 px-1 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                      filter === f
                        ? 'bg-brand-primary text-brand-primary-text border-brand-primary'
                        : 'bg-background text-brand-text-secondary border-border hover:bg-accent'
                    }`}
                  >
                    {isThai
                      ? f === 'all' ? 'ทั้งหมด' : f === 'active' ? 'รอดำเนินการ' : 'เสร็จสิ้น'
                      : f}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </aside>

        {/* Right Column: Task List */}
        <main className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-bold text-brand-text-secondary uppercase tracking-widest ds-tabular-nums">
              {isThai ? `พบ ${filteredTasks.length} รายการ` : `Found ${filteredTasks.length} tasks`}
            </div>
            <div className="flex items-center gap-4 text-[10px] font-mono ds-tabular-nums text-brand-text-secondary uppercase">
              <span className="flex items-center gap-1.5">
                <Circle className="w-2.5 h-2.5 text-brand-text-accent" aria-hidden="true" />
                {tasks.filter(t => !t.completed).length} Pending
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" aria-hidden="true" />
                {tasks.filter(t => t.completed).length} Done
              </span>
            </div>
          </div>

          <div className="space-y-4 min-h-[400px]">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-20 space-y-4">
                <Loader2 className="w-10 h-10 text-brand-text-accent animate-spin" aria-hidden="true" />
                <p className="text-sm font-medium text-brand-text-secondary">{isThai ? 'กำลังโหลดข้อมูล...' : 'Synchronizing with Cloud...'}</p>
              </div>
            ) : filteredTasks.length === 0 ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col items-center justify-center py-20 bg-card rounded-3xl border border-dashed border-border text-center space-y-4"
              >
                <div className="w-16 h-16 bg-background rounded-full flex items-center justify-center text-slate-400">
                  {searchQuery ? <Search className="w-8 h-8" aria-hidden="true" /> : <Layout className="w-8 h-8" aria-hidden="true" />}
                </div>
                <div className="space-y-1">
                  <h3 className="font-bold text-text">
                    {searchQuery
                      ? (isThai ? 'ไม่พบงานที่ค้นหา' : 'No results found')
                      : (isThai ? 'ยังไม่มีงานในรายการ' : 'No tasks yet')}
                  </h3>
                  <p className="text-xs text-brand-text-secondary">
                    {searchQuery
                      ? (isThai ? 'ลองเปลี่ยนคำค้นหาดูใหม่' : 'Try adjusting your search query')
                      : (isThai ? 'เริ่มเพิ่มงานแรกของคุณได้เลย!' : 'Get started by creating your first task!')}
                  </p>
                </div>
              </motion.div>
            ) : (
              <AnimatePresence mode="popLayout">
                {filteredTasks.map((task) => (
                  <motion.div
                    key={task.id}
                    layout
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className={`group bg-card p-5 rounded-2xl border transition-all duration-300 flex items-start justify-between gap-4 shadow-sm hover:shadow-md ${
                      task.completed ? 'border-border/50 bg-slate-50/50 dark:bg-slate-900/30' : 'border-border border-crisp hover:border-primary/40'
                    }`}
                  >
                    <div className="flex items-start gap-4 min-w-0">
                      <button
                        type="button"
                        aria-pressed={task.completed}
                        aria-label={
                          task.completed
                            ? isThai ? `ยกเลิกสถานะเสร็จสิ้นของงาน ${task.title}` : `Mark ${task.title} as pending`
                            : isThai ? `ทำเครื่องหมายว่าเสร็จสิ้นสำหรับงาน ${task.title}` : `Mark ${task.title} as completed`
                        }
                        onClick={() => updateTaskStatus(task.id, !task.completed)}
                        className={`mt-0.5 shrink-0 min-w-[var(--ds-touch-min)] min-h-[var(--ds-touch-min)] rounded-xl flex items-center justify-center transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                          task.completed
                            ? 'bg-emerald-600 text-white'
                            : 'bg-background border-2 border-border text-transparent hover:border-primary'
                        }`}
                      >
                        {task.completed ? <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> : <Circle className="w-4 h-4" aria-hidden="true" />}
                      </button>
                      <div className="min-w-0">
                        <h3 className={`font-bold text-base transition-all ${task.completed ? 'text-brand-text-secondary line-through' : 'text-text'}`}>
                          {task.title}
                        </h3>
                        {task.description && (
                          <p className={`text-xs mt-1 transition-all ${task.completed ? 'text-brand-text-secondary' : 'text-text/70'}`}>
                            {task.description}
                          </p>
                        )}
                        <div className="flex items-center gap-3 mt-3">
                          <div className="flex items-center gap-1.5 text-[10px] font-bold text-brand-text-secondary ds-tabular-nums uppercase tracking-widest">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{new Date(task.updatedAt).toLocaleDateString()}</span>
                          </div>
                          {task.completed && (
                            <div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
                              <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Completed</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteTask(task.id)}
                      aria-label={isThai ? `ลบงาน ${task.title}` : `Delete task ${task.title}`}
                      className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 min-w-[var(--ds-touch-min)] min-h-[var(--ds-touch-min)] p-2 rounded-xl text-brand-text-secondary hover:text-rose-500 hover:bg-rose-500/10 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta flex items-center justify-center"
                      title={isThai ? 'ลบงาน' : 'Delete task'}
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
