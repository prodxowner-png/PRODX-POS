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
import { useOfflineStatus } from '../../context/OfflineContext';
import { useConfirmation } from '../../context/ConfirmationDialogContext';
import { motion, AnimatePresence } from 'motion/react';

export default function TaskManagementScreen() {
  const { tasks, loading, error, addTask, updateTaskStatus, deleteTask } = useTasks();
  const { session, logout } = useAuth();
  const { addToast } = useToast();
  const { language } = useLanguage();
  const { isOnline } = useOfflineStatus();
  const { confirm } = useConfirmation();
  const isThai = language === 'th';

  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const handleSignOut = async () => {
    const confirmed = await confirm({
      title: isThai ? 'ยืนยันออกจากระบบ POS?' : 'Sign Out of PRODX POS?',
      message: isThai
        ? 'การออกจากระบบจะปิดเซสชันการทำงานปัจจุบันของเครื่อง POS นี้'
        : 'Signing out will end your active POS session on this terminal.',
      confirmText: isThai ? 'ออกจากระบบ' : 'Sign Out',
      cancelText: isThai ? 'ยกเลิก' : 'Cancel',
      variant: 'warning',
      icon: 'warning',
    });
    if (!confirmed) return;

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

  const handleConfirmDeleteTask = async (taskId: string, title: string) => {
    const confirmed = await confirm({
      title: isThai ? 'ยืนยันลบงานนี้?' : 'Delete this task?',
      message: isThai
        ? `คุณต้องการลบงาน "${title}" ออกจากรายการใช่หรือไม่?`
        : `Are you sure you want to delete "${title}"?`,
      confirmText: isThai ? 'ลบงาน' : 'Delete Task',
      cancelText: isThai ? 'ยกเลิก' : 'Cancel',
      variant: 'danger',
      icon: 'trash',
    });
    if (!confirmed) return;

    try {
      await deleteTask(taskId);
      addToast({
        type: 'info',
        title: isThai ? 'ลบงานแล้ว' : 'Task Deleted',
        message: title,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: isThai ? 'ลบงานไม่สำเร็จ' : 'Delete Failed',
        message: err?.message || String(err),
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
      <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-card p-8 rounded-3xl border border-border border-crisp shadow-xl space-y-8"
        >
          <div className="w-20 h-20 bg-primary/10 rounded-3xl flex items-center justify-center mx-auto text-brand-text-accent">
            <Layout className="w-10 h-10" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl font-black text-text tracking-tight">
              {isThai ? 'ระบบจัดการงาน' : 'Task Manager'}
            </h1>
            <p className="text-text/60 font-medium">
              {isThai
                ? 'กรุณาเข้าสู่ระบบ POS ก่อน เพื่อจัดการงานส่วนตัวของคุณ'
                : 'Sign in through the PRODX POS login before managing your personal tasks'}
            </p>
          </div>
          <p className="text-sm text-text/60">{isThai ? 'ใช้หน้าล็อกอินของ PRODX POS เพื่อยืนยันตัวตน' : 'Use the PRODX POS login to authenticate.'}</p>
          <div className="flex items-center gap-2 justify-center text-[11px] text-brand-text-secondary font-mono tabular-nums uppercase tracking-widest">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Enterprise Security Enabled</span>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="h-full w-full overflow-y-auto overscroll-y-contain overflow-x-hidden">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:pb-12 space-y-6 sm:space-y-8 min-w-0">
      {/* Header section */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6 pb-5 sm:pb-6 border-b border-border">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 bg-primary rounded-2xl flex items-center justify-center text-primary-foreground shadow-lg shadow-primary/20 shrink-0">
            <Layout className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-black text-text tracking-tight">
              {isThai ? 'งานของฉัน' : 'My Personal Tasks'}
            </h1>
            <div className="flex items-center gap-2 text-xs text-text/60 font-medium mt-0.5 truncate">
              <UserIcon className="w-3.5 h-3.5 text-brand-text-accent shrink-0" />
              <span className="truncate">{session.currentUser.email}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden md:flex flex-col items-end mr-2">
            <div className="text-[10px] font-bold text-brand-text-secondary uppercase tracking-widest leading-none mb-1">
              {isThai ? 'สถานะการเชื่อมต่อ' : 'Sync Status'}
            </div>
            <div
              className={`text-[11px] font-mono tabular-nums flex items-center gap-1 ${
                error
                  ? 'text-danger-text'
                  : isOnline
                  ? 'text-emerald-500'
                  : 'text-amber-500'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  error
                    ? 'bg-danger'
                    : isOnline
                    ? 'bg-emerald-500 animate-pulse motion-reduce:animate-none'
                    : 'bg-amber-500'
                }`}
                aria-hidden="true"
              />
              {error
                ? (isThai ? 'ซิงก์ขัดข้อง' : 'Sync Error')
                : isOnline
                ? (isThai ? 'เชื่อมต่อปกติ' : 'Real-time Sync Active')
                : (isThai ? 'โหมดออฟไลน์' : 'Offline Mode')}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[44px] flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-500 transition-all text-sm font-bold text-text/70 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
          >
            <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isThai ? 'ออกจากระบบ' : 'Sign Out'}</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
        {/* Left Column: Form & Filters */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="bg-card p-5 sm:p-6 rounded-3xl border border-border border-crisp shadow-sm space-y-5 sm:space-y-6">
            <h2 className="text-sm font-black text-brand-text-secondary uppercase tracking-widest flex items-center gap-2">
              <Plus className="w-4 h-4 text-brand-text-accent" />
              {isThai ? 'เพิ่มงานใหม่' : 'Create New Task'}
            </h2>
            <form onSubmit={handleAddTask} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="task-title-input" className="text-xs font-bold text-text/60 ml-1">{isThai ? 'หัวข้องาน' : 'Task Title'}</label>
                <input
                  id="task-title-input"
                  name="taskTitle"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={isThai ? 'จะทำอะไรดี?' : 'What needs to be done?'}
                  className="w-full min-h-[44px] bg-background border border-border rounded-xl px-4 py-3 text-base sm:text-sm focus:outline-hidden focus:ring-2 focus:ring-cta transition-all placeholder:text-brand-text-secondary"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="task-desc-input" className="text-xs font-bold text-text/60 ml-1">{isThai ? 'รายละเอียด (ระบุหรือไม่ก็ได้)' : 'Description (Optional)'}</label>
                <textarea
                  id="task-desc-input"
                  name="taskDescription"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder={isThai ? 'โน้ตเพิ่มเติม...' : 'Add some notes...'}
                  className="w-full bg-background border border-border rounded-xl px-4 py-3 text-base sm:text-sm focus:outline-hidden focus:ring-2 focus:ring-cta transition-all min-h-[100px] resize-none placeholder:text-brand-text-secondary"
                />
              </div>
              <button
                type="submit"
                disabled={isAdding || !newTitle.trim()}
                className="w-full min-h-[44px] bg-cta hover:bg-cta-hover disabled:opacity-50 text-cta-text font-bold py-3.5 px-6 rounded-2xl transition-all shadow-lg shadow-cta/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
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

          <section className="bg-card p-5 sm:p-6 rounded-3xl border border-border border-crisp shadow-sm space-y-5 sm:space-y-6">
            <h2 className="text-sm font-black text-brand-text-secondary uppercase tracking-widest flex items-center gap-2">
              <Filter className="w-4 h-4 text-brand-text-accent" aria-hidden="true" />
              {isThai ? 'ตัวกรอง' : 'Filter & Search'}
            </h2>
            <div className="space-y-4">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-brand-text-secondary" aria-hidden="true" />
                <input
                  id="task-search-input"
                  name="taskSearch"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={isThai ? 'ค้นหางาน' : 'Search tasks'}
                  placeholder={isThai ? 'ค้นหางาน...' : 'Search tasks...'}
                  className="w-full min-h-[44px] bg-background border border-border rounded-xl pl-10 pr-4 py-2.5 text-base sm:text-xs focus:outline-hidden focus:ring-1 focus:ring-cta"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['all', 'active', 'completed'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={`min-h-[44px] py-2 px-1 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                      filter === f
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-text/60 border-border hover:bg-card-hover'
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
        <section aria-label={isThai ? 'รายการงาน' : 'Task list'} className="lg:col-span-8 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-danger/40 bg-danger-subtle text-danger-text text-xs font-semibold"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-bold text-brand-text-secondary uppercase tracking-widest">
              {isThai ? `พบ ${filteredTasks.length} รายการ` : `Found ${filteredTasks.length} tasks`}
            </div>
            <div className="flex items-center gap-4 text-[10px] font-mono tabular-nums text-brand-text-secondary uppercase">
              <span className="flex items-center gap-1.5">
                <Circle className="w-2.5 h-2.5 text-brand-text-accent" aria-hidden="true" />
                {tasks.filter(t => !t.completed).length} {isThai ? 'รอดำเนินการ' : 'Pending'}
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" aria-hidden="true" />
                {tasks.filter(t => t.completed).length} {isThai ? 'เสร็จสิ้น' : 'Done'}
              </span>
            </div>
          </div>

          <div className="space-y-4 min-h-[400px]">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-20 space-y-4">
                <Loader2 className="w-10 h-10 text-brand-text-accent animate-spin" />
                <p className="text-sm font-medium text-brand-text-secondary">{isThai ? 'กำลังโหลดข้อมูล...' : 'Synchronizing with Cloud...'}</p>
              </div>
            ) : filteredTasks.length === 0 ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col items-center justify-center py-20 bg-card rounded-3xl border border-dashed border-border text-center space-y-4"
              >
                <div className="w-16 h-16 bg-background rounded-full flex items-center justify-center text-slate-400">
                  {searchQuery ? <Search className="w-8 h-8" /> : <Layout className="w-8 h-8" />}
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
                    className={`group bg-card p-4 sm:p-5 rounded-2xl border transition-all duration-300 flex items-start justify-between gap-3 sm:gap-4 shadow-sm hover:shadow-md ${
                      task.completed ? 'border-border/50 bg-background/60 opacity-85' : 'border-border border-crisp hover:border-primary/40'
                    }`}
                  >
                    <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                      <button
                        type="button"
                        aria-label={task.completed ? (isThai ? `ยกเลิกสถานะเสร็จสิ้นของ ${task.title}` : `Mark ${task.title} incomplete`) : (isThai ? `ทำเครื่องหมายเสร็จสิ้น ${task.title}` : `Mark ${task.title} complete`)}
                        onClick={() => updateTaskStatus(task.id, !task.completed)}
                        className={`shrink-0 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                          task.completed
                            ? 'bg-emerald-500 text-white'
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
                          <p className={`text-xs mt-1 transition-all ${task.completed ? 'text-brand-text-secondary' : 'text-text/60'}`}>
                            {task.description}
                          </p>
                        )}
                        <div className="flex items-center gap-3 mt-3">
                          <div className="flex items-center gap-1.5 text-[10px] font-bold text-brand-text-secondary uppercase tracking-widest">
                            <Clock className="w-3.5 h-3.5" />
                            <span>{new Date(task.updatedAt).toLocaleDateString()}</span>
                          </div>
                          {task.completed && (
                            <div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-500 uppercase tracking-widest">
                              <CheckCircle className="w-3.5 h-3.5" />
                              <span>Completed</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={isThai ? `ลบงาน ${task.title}` : `Delete task ${task.title}`}
                      onClick={() => void handleConfirmDeleteTask(task.id, task.title)}
                      className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 min-w-[44px] min-h-[44px] p-2 rounded-xl text-brand-text-secondary hover:text-rose-500 hover:bg-rose-500/10 transition-all cursor-pointer flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                      title={isThai ? 'ลบงาน' : 'Delete task'}
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}
          </div>
        </section>
      </div>
      </div>
    </div>
  );
}
