import React, { useState } from 'react';
import { Bot, X, Send, Sparkles } from 'lucide-react';
import { aiService } from '../../services/aiService';
import type { NavRoute } from '../layout/Sidebar';

export interface FrontendAssistantProps {
  currentRoute?: NavRoute;
}

export function FrontendAssistant({ currentRoute }: FrontendAssistantProps = {}) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([
    {
      role: 'assistant',
      content: 'สวัสดีครับ! ผมคือ Gemini AI Assistant ประจำ PRODX-POS พร้อมช่วยเหลือคุณในการใช้งานระบบ, ค้นหาสินค้า, ตรวจสอบคำสั่งซื้อ หรือตอบข้อสงสัยต่างๆ ครับ มีอะไรให้ผมช่วยไหมครับ?',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    const userMsg = input.trim();
    const priorHistory = messages;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: userMsg }]);
    setLoading(true);

    try {
      const reply = await aiService.askFrontendAssistant(userMsg, priorHistory);
      setMessages((prev) => [...prev, { role: 'assistant', content: reply }]);
    } catch (error) {
      const fallback = error instanceof Error && error.message
        ? error.message
        : 'ไม่สามารถติดต่อเซิร์ฟเวอร์ AI ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';
      setMessages((prev) => [...prev, { role: 'assistant', content: fallback }]);
    } finally {
      setLoading(false);
    }
  };

  const isPosRoute = currentRoute === 'pos';
  // On POS route, avoid covering the right-hand desktop Cart checkout CTA and mobile right-column "+" buttons.
  const positionClass = isPosRoute
    ? 'bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] left-3 right-auto tablet-landscape:bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:bottom-10 lg:left-[248px] xl:left-[292px] [@media(max-height:460px)]:hidden'
    : 'bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] right-3 lg:bottom-10 lg:right-4 [@media(max-height:460px)]:bottom-3';

  return (
    <div className={`fixed z-40 ${positionClass}`}>
      {!isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="เปิด Gemini AI Assistant"
          className="flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark text-primary-foreground min-h-[44px] min-w-[44px] px-2.5 xl:px-3.5 py-2 rounded-full shadow-lg border border-border/40 transition-transform hover:scale-105 active:scale-95 cursor-pointer"
          title="เปิด Gemini AI Assistant"
        >
          <Sparkles className="w-4 h-4 text-cta shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline font-bold text-xs whitespace-nowrap">AI Assistant</span>
        </button>
      ) : (
        <div
          role="dialog"
          aria-label="Gemini Front-End AI Assistant"
          className="w-[min(24rem,calc(100vw-1.5rem))] bg-card text-text rounded-2xl shadow-2xl border border-border border-crisp flex flex-col overflow-hidden max-h-[min(540px,calc(100dvh-9rem))]"
        >
          {/* Header */}
          <div className="bg-primary px-4 py-3 text-primary-foreground flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="w-5 h-5 text-cta shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="font-semibold text-sm truncate">Gemini Front-End AI</h3>
                <p className="text-xs opacity-80 truncate">Online 24/7 พร้อมช่วยเหลือคุณ</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="ปิดหน้าต่าง AI Assistant"
              className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center hover:bg-white/10 rounded-lg text-primary-foreground transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-background min-h-[240px] max-h-[360px]">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4 text-primary" aria-hidden="true" />
                  </div>
                )}
                <div
                  className={`max-w-[78%] px-3 py-2 rounded-xl text-xs sm:text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-primary text-primary-foreground rounded-br-none'
                      : 'bg-card text-text border border-border shadow-sm rounded-bl-none'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex gap-2 items-center text-text/60 text-xs italic">
                <Sparkles className="w-3.5 h-3.5 animate-spin text-primary" aria-hidden="true" />
                กำลังประมวลผลคำตอบ...
              </div>
            )}
          </div>

          {/* Input Form */}
          <form onSubmit={handleSend} className="p-3 bg-card border-t border-border border-crisp flex gap-2">
            <input
              id="frontend-assistant-input"
              name="assistantPrompt"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                  e.preventDefault();
                }
              }}
              aria-label="พิมพ์คำถามหรือขอความช่วยเหลือ"
              placeholder="พิมพ์คำถามหรือขอความช่วยเหลือ..."
              className="flex-1 min-h-[44px] px-3 py-2 text-base sm:text-sm bg-background text-text rounded-xl border border-border focus:border-primary focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="ส่งข้อความถึง AI Assistant"
              className="bg-primary hover:bg-primary-dark disabled:opacity-50 text-primary-foreground min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
