'use client'

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { callAIAgent, extractText } from '@/lib/aiAgent'
import { copyToClipboard } from '@/lib/clipboard'
import { cn, generateUUID } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { VscTerminal, VscSearch, VscAdd, VscCopy, VscCheck, VscSend, VscChevronLeft, VscChevronRight, VscTrash } from 'react-icons/vsc'
import { HiOutlineDocumentText, HiOutlineExclamationTriangle, HiOutlineChartBar, HiOutlineClipboardDocumentList } from 'react-icons/hi2'
import { BiServer } from 'react-icons/bi'

// ============================================================
// Constants
// ============================================================
const AGENT_ID = '69982a7bad21b9c50a06f9a9'

// ============================================================
// Types
// ============================================================
interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: Date
  isError?: boolean
}

interface Conversation {
  id: string
  title: string
  messages: Message[]
  createdAt: Date
  sessionId: string
}

// ============================================================
// Inline formatting helper
// ============================================================
function formatInline(text: string): React.ReactNode {
  if (!text) return null
  const tokens: React.ReactNode[] = []
  let remaining = text
  let keyIdx = 0

  while (remaining.length > 0) {
    const boldMatch = remaining.match(/\*\*(.*?)\*\*/)
    const codeMatch = remaining.match(/`([^`]+)`/)
    const linkMatch = remaining.match(/\[([^\]]+)\]\(([^)]+)\)/)

    const candidates: Array<{ index: number; length: number; node: React.ReactNode }> = []

    if (boldMatch && boldMatch.index !== undefined) {
      candidates.push({
        index: boldMatch.index,
        length: boldMatch[0].length,
        node: <strong key={`b-${keyIdx++}`} className="font-semibold text-foreground">{boldMatch[1]}</strong>,
      })
    }
    if (codeMatch && codeMatch.index !== undefined) {
      candidates.push({
        index: codeMatch.index,
        length: codeMatch[0].length,
        node: <code key={`c-${keyIdx++}`} className="rounded px-1.5 py-0.5 text-xs font-mono bg-muted text-pink-400">{codeMatch[1]}</code>,
      })
    }
    if (linkMatch && linkMatch.index !== undefined) {
      candidates.push({
        index: linkMatch.index,
        length: linkMatch[0].length,
        node: <a key={`l-${keyIdx++}`} href={linkMatch[2]} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:text-primary/80">{linkMatch[1]}</a>,
      })
    }

    if (candidates.length === 0) {
      tokens.push(remaining)
      break
    }

    candidates.sort((a, b) => a.index - b.index)
    const winner = candidates[0]

    if (winner.index > 0) {
      tokens.push(remaining.slice(0, winner.index))
    }
    tokens.push(winner.node)
    remaining = remaining.slice(winner.index + winner.length)
  }

  return <>{tokens}</>
}

// ============================================================
// Markdown renderer
// ============================================================
function renderMarkdown(text: string): React.ReactNode {
  if (!text) return null

  const lines = text.split('\n')
  const elements: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Code block
    if (line.trimStart().startsWith('```')) {
      const lang = line.trimStart().slice(3).trim()
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      i++ // skip closing ```
      const codeContent = codeLines.join('\n')
      elements.push(
        <CodeBlock key={`code-${elements.length}`} code={codeContent} language={lang} />
      )
      continue
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
      elements.push(<hr key={`hr-${elements.length}`} className="my-4 border-border" />)
      i++
      continue
    }

    // Headers
    if (line.startsWith('#### ')) {
      elements.push(<h4 key={`h4-${elements.length}`} className="font-semibold text-sm mt-4 mb-1.5 tracking-tight text-foreground">{formatInline(line.slice(5))}</h4>)
      i++
      continue
    }
    if (line.startsWith('### ')) {
      elements.push(<h3 key={`h3-${elements.length}`} className="font-semibold text-base mt-4 mb-1.5 tracking-tight text-foreground">{formatInline(line.slice(4))}</h3>)
      i++
      continue
    }
    if (line.startsWith('## ')) {
      elements.push(<h2 key={`h2-${elements.length}`} className="font-bold text-lg mt-5 mb-2 tracking-tight text-foreground">{formatInline(line.slice(3))}</h2>)
      i++
      continue
    }
    if (line.startsWith('# ')) {
      elements.push(<h1 key={`h1-${elements.length}`} className="font-bold text-xl mt-5 mb-2 tracking-tight text-foreground">{formatInline(line.slice(2))}</h1>)
      i++
      continue
    }

    // Blockquote
    if (line.startsWith('> ')) {
      const quoteLines: string[] = [line.slice(2)]
      i++
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2))
        i++
      }
      elements.push(
        <blockquote key={`bq-${elements.length}`} className="my-3 border-l-4 border-primary pl-4 text-muted-foreground italic text-sm">
          {quoteLines.map((ql, qi) => <p key={qi} className="mb-1">{formatInline(ql)}</p>)}
        </blockquote>
      )
      continue
    }

    // Table
    if (line.includes('|') && line.trim().startsWith('|')) {
      const tableRows: string[] = [line]
      i++
      while (i < lines.length && lines[i].includes('|') && lines[i].trim().startsWith('|')) {
        tableRows.push(lines[i])
        i++
      }
      const parseRow = (row: string) => row.split('|').filter((_, idx, arr) => idx > 0 && idx < arr.length - 1).map(c => c.trim())
      const headerCells = parseRow(tableRows[0])
      const isSeparator = (row: string) => /^\|[\s\-:|]+\|$/.test(row.trim())
      const bodyStart = tableRows.length > 1 && isSeparator(tableRows[1]) ? 2 : 1
      const bodyRows = tableRows.slice(bodyStart).map(parseRow)

      elements.push(
        <div key={`tbl-${elements.length}`} className="my-3 overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50">
                {headerCells.map((cell, ci) => (
                  <th key={ci} className="px-3 py-2 text-left font-semibold text-foreground border-b border-border">{formatInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="border-b border-border last:border-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-3 py-2 text-muted-foreground">{formatInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    // Unordered list
    if (line.match(/^\s*[-*]\s/)) {
      const listItems: { indent: number; text: string }[] = []
      while (i < lines.length && lines[i].match(/^\s*[-*]\s/)) {
        const match = lines[i].match(/^(\s*)[-*]\s(.*)/)
        if (match) {
          listItems.push({ indent: match[1].length, text: match[2] })
        }
        i++
      }
      elements.push(
        <ul key={`ul-${elements.length}`} className="my-2 space-y-1">
          {listItems.map((item, li) => (
            <li key={li} className="flex items-start gap-2 text-sm" style={{ paddingLeft: `${Math.min(item.indent, 8) * 4 + 4}px` }}>
              <span className="mt-2 h-1.5 w-1.5 rounded-full bg-primary flex-shrink-0" />
              <span className="text-muted-foreground">{formatInline(item.text)}</span>
            </li>
          ))}
        </ul>
      )
      continue
    }

    // Ordered list
    if (line.match(/^\s*\d+\.\s/)) {
      const listItems: { num: string; text: string }[] = []
      while (i < lines.length && lines[i].match(/^\s*\d+\.\s/)) {
        const match = lines[i].match(/^\s*(\d+)\.\s(.*)/)
        if (match) {
          listItems.push({ num: match[1], text: match[2] })
        }
        i++
      }
      elements.push(
        <ol key={`ol-${elements.length}`} className="my-2 space-y-1 pl-4">
          {listItems.map((item, li) => (
            <li key={li} className="flex items-start gap-2 text-sm">
              <span className="text-primary font-semibold text-xs mt-0.5 min-w-[1rem]">{item.num}.</span>
              <span className="text-muted-foreground">{formatInline(item.text)}</span>
            </li>
          ))}
        </ol>
      )
      continue
    }

    // Empty line
    if (!line.trim()) {
      elements.push(<div key={`sp-${elements.length}`} className="h-2" />)
      i++
      continue
    }

    // Regular paragraph
    elements.push(<p key={`p-${elements.length}`} className="text-sm leading-relaxed text-muted-foreground">{formatInline(line)}</p>)
    i++
  }

  return <div className="space-y-1">{elements}</div>
}

// ============================================================
// Code block component with copy
// ============================================================
function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    const ok = await copyToClipboard(code)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div className="my-3 rounded-xl border border-border overflow-hidden bg-background shadow-lg">
      <div className="flex items-center justify-between px-4 py-2 bg-muted/50 border-b border-border">
        <span className="text-xs font-mono text-muted-foreground">{language || 'plaintext'}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          {copied ? <VscCheck className="h-3.5 w-3.5 text-green-400" /> : <VscCopy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto">
        <code className="text-xs font-mono leading-relaxed text-foreground whitespace-pre">{code}</code>
      </pre>
    </div>
  )
}

// ============================================================
// Typing indicator
// ============================================================
function TypingIndicator() {
  return (
    <div className="flex items-center gap-1.5 py-2 px-1">
      <span className="h-2 w-2 rounded-full bg-primary animate-bounce" style={{ animationDelay: '0ms' }} />
      <span className="h-2 w-2 rounded-full bg-primary animate-bounce" style={{ animationDelay: '150ms' }} />
      <span className="h-2 w-2 rounded-full bg-primary animate-bounce" style={{ animationDelay: '300ms' }} />
    </div>
  )
}

// ============================================================
// Sample data
// ============================================================
function getSampleConversations(): Conversation[] {
  const now = new Date()
  return [
    {
      id: 'sample-1',
      title: 'Analyzing high latency in payment service',
      sessionId: generateUUID(),
      createdAt: new Date(now.getTime() - 3600000),
      messages: [
        { id: 's1m1', role: 'user', content: 'Our payment service is experiencing p99 latency spikes above 2 seconds. The service runs on Kubernetes and uses PostgreSQL. What should I investigate?', timestamp: new Date(now.getTime() - 3600000) },
        { id: 's1m2', role: 'assistant', content: '## Payment Service Latency Investigation\n\nHigh p99 latency spikes in a Kubernetes-based payment service with PostgreSQL can stem from several areas. Here is a systematic approach:\n\n### 1. Database Layer\n- Check **slow query logs** in PostgreSQL for queries exceeding your SLO threshold\n- Look for **lock contention** using `pg_stat_activity`\n- Review **connection pool** utilization (PgBouncer / built-in pool)\n\n```sql\nSELECT pid, now() - pg_stat_activity.query_start AS duration, query, state\nFROM pg_stat_activity\nWHERE state != \'idle\'\nORDER BY duration DESC;\n```\n\n### 2. Kubernetes Resources\n- Check pod **CPU/memory limits** -- throttling causes tail latency\n- Review **HPA** (Horizontal Pod Autoscaler) metrics\n- Look for **node pressure** conditions\n\n### 3. Network\n- Check for **DNS resolution delays** within the cluster\n- Review **service mesh** latency (if using Istio/Linkerd)\n- Look at **inter-zone traffic** patterns\n\n> **Recommendation:** Start with database slow queries -- they are the most common cause of p99 spikes in payment services.\n\n### Useful Commands\n\n```bash\nkubectl top pods -n payments\nkubectl describe hpa -n payments\nkubectl logs -n payments deployment/payment-svc --tail=100\n```\n\nWould you like me to help draft an incident response runbook for this scenario?', timestamp: new Date(now.getTime() - 3500000) },
      ],
    },
    {
      id: 'sample-2',
      title: 'Error budget policy review',
      sessionId: generateUUID(),
      createdAt: new Date(now.getTime() - 7200000),
      messages: [
        { id: 's2m1', role: 'user', content: 'Explain error budgets and how to set up an error budget policy for our team.', timestamp: new Date(now.getTime() - 7200000) },
        { id: 's2m2', role: 'assistant', content: '## Error Budgets Explained\n\nAn **error budget** is the maximum amount of unreliability your service can have before users are materially impacted. It is derived directly from your **SLO** (Service Level Objective).\n\n### The Formula\n\n```\nError Budget = 1 - SLO target\n```\n\nFor example:\n- **99.9% availability SLO** = 0.1% error budget = ~43 minutes/month downtime\n- **99.95% availability SLO** = 0.05% error budget = ~22 minutes/month\n\n### Error Budget Policy Components\n\n| Component | Description |\n|---|---|\n| **Threshold** | What % of budget remaining triggers action |\n| **Escalation** | Who gets notified at each threshold |\n| **Actions** | What changes when budget is exhausted |\n| **Reset Period** | Rolling window (usually 30 days) |\n\n### Recommended Policy Tiers\n\n1. **Budget > 50%** -- Normal development velocity, feature work continues\n2. **Budget 25-50%** -- Increased monitoring, reliability reviews required for new deploys\n3. **Budget < 25%** -- Feature freeze, all engineering effort on reliability\n4. **Budget exhausted (0%)** -- Full freeze, postmortem required, executive review\n\n> The key insight: error budgets align incentives between product velocity and reliability. Teams that ship carefully keep their budget and ship faster overall.', timestamp: new Date(now.getTime() - 7100000) },
      ],
    },
    {
      id: 'sample-3',
      title: 'Postmortem template for outage',
      sessionId: generateUUID(),
      createdAt: new Date(now.getTime() - 86400000),
      messages: [
        { id: 's3m1', role: 'user', content: 'Help me draft a postmortem for a 45-minute outage caused by a bad database migration.', timestamp: new Date(now.getTime() - 86400000) },
        { id: 's3m2', role: 'assistant', content: '## Postmortem: Database Migration Outage\n\n**Date:** Today\n**Duration:** 45 minutes\n**Severity:** SEV-1\n**Author:** [Your Name]\n\n---\n\n### Summary\n\nA database schema migration caused a 45-minute service outage affecting all users. The migration introduced a lock on the `orders` table that blocked all read/write operations.\n\n### Impact\n\n- **Duration:** 45 minutes\n- **Users affected:** 100% of active users\n- **Revenue impact:** Estimated $XX,XXX in lost transactions\n- **SLO impact:** Consumed approximately 100% of monthly error budget\n\n### Timeline\n\n- `09:00` - Migration deployed via CI/CD pipeline\n- `09:02` - Alerts fire: p99 latency > 5s, error rate > 50%\n- `09:05` - On-call engineer acknowledges alert\n- `09:10` - Root cause identified as table lock from migration\n- `09:15` - Decision made to rollback migration\n- `09:30` - Rollback script executed\n- `09:45` - Service fully recovered, monitoring confirms normal metrics\n\n### Root Cause\n\nThe migration ran an `ALTER TABLE` with a default value on a large table (~50M rows), which acquired an `ACCESS EXCLUSIVE` lock in PostgreSQL, blocking all concurrent queries.\n\n### Action Items\n\n1. **Implement migration linting** -- Add `pg_lint` to CI to detect dangerous migrations\n2. **Require staging validation** -- All migrations must run against a production-sized staging DB\n3. **Add lock timeout** -- Set `lock_timeout = 5s` for all migration sessions\n4. **Runbook update** -- Document migration rollback procedures\n\n### Lessons Learned\n\n- Large table migrations need special handling (e.g., `CREATE INDEX CONCURRENTLY`)\n- The on-call escalation path worked well -- detection to acknowledgment was 3 minutes\n- We need automated migration safety checks in our CI pipeline', timestamp: new Date(now.getTime() - 86300000) },
      ],
    },
  ]
}

// ============================================================
// ErrorBoundary
// ============================================================
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
          <div className="text-center p-8 max-w-md">
            <h2 className="text-xl font-semibold mb-2">Something went wrong</h2>
            <p className="text-muted-foreground mb-4 text-sm">{this.state.error}</p>
            <button
              onClick={() => this.setState({ hasError: false, error: '' })}
              className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm"
            >
              Try again
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// ============================================================
// Main Page
// ============================================================
export default function Page() {
  // --------------- State ---------------
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [sampleDataOn, setSampleDataOn] = useState(false)
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // --------------- Derived ---------------
  const activeConversation = conversations.find(c => c.id === activeConversationId) ?? null
  const activeMessages = activeConversation?.messages ?? []

  const filteredConversations = conversations.filter(c => {
    if (!searchQuery.trim()) return true
    return c.title.toLowerCase().includes(searchQuery.toLowerCase())
  })

  // --------------- Effects ---------------
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeMessages.length, isLoading])

  // Auto-resize textarea
  const adjustTextarea = useCallback(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`
  }, [])

  useEffect(() => {
    adjustTextarea()
  }, [inputValue, adjustTextarea])

  // --------------- Sample data toggle ---------------
  useEffect(() => {
    if (sampleDataOn) {
      const samples = getSampleConversations()
      setConversations(samples)
      setActiveConversationId(samples[0].id)
    } else {
      setConversations([])
      setActiveConversationId(null)
    }
  }, [sampleDataOn])

  // --------------- Conversation actions ---------------
  const createNewConversation = useCallback(() => {
    const newConv: Conversation = {
      id: generateUUID(),
      title: 'New Conversation',
      messages: [],
      createdAt: new Date(),
      sessionId: generateUUID(),
    }
    setConversations(prev => [newConv, ...prev])
    setActiveConversationId(newConv.id)
    setInputValue('')
    textareaRef.current?.focus()
  }, [])

  const deleteConversation = useCallback((convId: string) => {
    setConversations(prev => prev.filter(c => c.id !== convId))
    if (activeConversationId === convId) {
      setActiveConversationId(null)
    }
  }, [activeConversationId])

  // --------------- Send message ---------------
  const sendMessage = useCallback(async (messageText?: string) => {
    const text = (messageText ?? inputValue).trim()
    if (!text || isLoading) return

    let convId = activeConversationId
    let sessionId = activeConversation?.sessionId ?? ''

    // Create conversation if none active
    if (!convId) {
      const newConv: Conversation = {
        id: generateUUID(),
        title: text.slice(0, 60),
        messages: [],
        createdAt: new Date(),
        sessionId: generateUUID(),
      }
      sessionId = newConv.sessionId
      convId = newConv.id
      setConversations(prev => [newConv, ...prev])
      setActiveConversationId(newConv.id)
    }

    const userMessage: Message = {
      id: generateUUID(),
      role: 'user',
      content: text,
      timestamp: new Date(),
    }

    // Update conversation with user message and set title if first message
    const capturedConvId = convId
    setConversations(prev =>
      prev.map(c => {
        if (c.id !== capturedConvId) return c
        const isFirst = c.messages.length === 0
        return {
          ...c,
          title: isFirst ? text.slice(0, 60) : c.title,
          messages: [...c.messages, userMessage],
        }
      })
    )

    setInputValue('')
    setIsLoading(true)
    setActiveAgentId(AGENT_ID)

    try {
      const result = await callAIAgent(text, AGENT_ID, { session_id: sessionId })

      if (result.success) {
        const responseText = extractText(result.response)
        const assistantMessage: Message = {
          id: generateUUID(),
          role: 'assistant',
          content: responseText || 'No response received.',
          timestamp: new Date(),
        }
        setConversations(prev =>
          prev.map(c => c.id === capturedConvId ? { ...c, messages: [...c.messages, assistantMessage] } : c)
        )
      } else {
        const errorMessage: Message = {
          id: generateUUID(),
          role: 'assistant',
          content: result.error || 'An error occurred while processing your request. Please try again.',
          timestamp: new Date(),
          isError: true,
        }
        setConversations(prev =>
          prev.map(c => c.id === capturedConvId ? { ...c, messages: [...c.messages, errorMessage] } : c)
        )
      }
    } catch {
      const errorMessage: Message = {
        id: generateUUID(),
        role: 'assistant',
        content: 'Network error. Please check your connection and try again.',
        timestamp: new Date(),
        isError: true,
      }
      setConversations(prev =>
        prev.map(c => c.id === capturedConvId ? { ...c, messages: [...c.messages, errorMessage] } : c)
      )
    } finally {
      setIsLoading(false)
      setActiveAgentId(null)
    }
  }, [inputValue, isLoading, activeConversationId, activeConversation?.sessionId])

  // --------------- Copy message ---------------
  const handleCopyMessage = useCallback(async (messageId: string, content: string) => {
    const ok = await copyToClipboard(content)
    if (ok) {
      setCopiedMessageId(messageId)
      setTimeout(() => setCopiedMessageId(null), 2000)
    }
  }, [])

  // --------------- Key handler ---------------
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }, [sendMessage])

  // --------------- Format time ---------------
  const formatTime = (date: Date) => {
    const d = new Date(date)
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  const formatDate = (date: Date) => {
    const d = new Date(date)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    if (diff < 60000) return 'Just now'
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
  }

  // --------------- Suggested prompts ---------------
  const suggestedPrompts = [
    { text: 'Analyze an incident', icon: HiOutlineExclamationTriangle },
    { text: 'Draft a postmortem', icon: HiOutlineDocumentText },
    { text: 'Explain error budgets', icon: HiOutlineChartBar },
    { text: 'Create a runbook', icon: HiOutlineClipboardDocumentList },
  ]

  // ============================================================
  // Render
  // ============================================================
  return (
    <ErrorBoundary>
      <TooltipProvider>
        <div className="min-h-screen h-screen flex bg-background text-foreground overflow-hidden font-sans">
          {/* ==================== SIDEBAR ==================== */}
          <div
            className={cn(
              'flex-shrink-0 border-r border-border bg-card flex flex-col transition-all duration-300 ease-in-out',
              sidebarOpen ? 'w-72' : 'w-0'
            )}
            style={{ overflow: 'hidden' }}
          >
            <div className="flex flex-col h-full min-w-[288px]">
              {/* Sidebar header */}
              <div className="p-4 flex-shrink-0">
                <Button
                  onClick={createNewConversation}
                  className="w-full justify-start gap-2 rounded-xl shadow-lg"
                  variant="default"
                >
                  <VscAdd className="h-4 w-4" />
                  New Chat
                </Button>
              </div>

              {/* Search */}
              <div className="px-4 pb-3 flex-shrink-0">
                <div className="relative">
                  <VscSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    placeholder="Search conversations..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-secondary border border-border rounded-xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
                  />
                </div>
              </div>

              <Separator />

              {/* Conversations list */}
              <ScrollArea className="flex-1">
                <div className="p-2 space-y-1">
                  {filteredConversations.length === 0 && (
                    <div className="px-3 py-8 text-center">
                      <VscTerminal className="h-8 w-8 mx-auto text-muted-foreground/50 mb-2" />
                      <p className="text-xs text-muted-foreground">
                        {searchQuery ? 'No matching conversations' : 'No conversations yet'}
                      </p>
                    </div>
                  )}
                  {filteredConversations.map(conv => (
                    <div
                      key={conv.id}
                      className={cn(
                        'group flex items-center gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition-all duration-200',
                        conv.id === activeConversationId
                          ? 'bg-secondary shadow-md'
                          : 'hover:bg-secondary/50'
                      )}
                      onClick={() => setActiveConversationId(conv.id)}
                    >
                      <VscTerminal className="h-4 w-4 flex-shrink-0 text-primary" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate text-foreground">{conv.title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{formatDate(conv.createdAt)}</p>
                      </div>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              deleteConversation(conv.id)
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-all"
                          >
                            <VscTrash className="h-3.5 w-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="right">
                          <p>Delete conversation</p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  ))}
                </div>
              </ScrollArea>

              {/* Agent info footer */}
              <div className="p-3 border-t border-border flex-shrink-0">
                <div className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-secondary/50">
                  <BiServer className="h-4 w-4 text-primary flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">SRE Assistant Agent</p>
                    <p className="text-xs text-muted-foreground">Perplexity sonar-pro</p>
                  </div>
                  <span className={cn('h-2 w-2 rounded-full flex-shrink-0', activeAgentId ? 'bg-green-400 animate-pulse' : 'bg-muted-foreground/40')} />
                </div>
              </div>
            </div>
          </div>

          {/* ==================== MAIN CHAT AREA ==================== */}
          <div className="flex-1 flex flex-col min-w-0">
            {/* Header */}
            <header className="flex-shrink-0 flex items-center justify-between px-4 py-3 border-b border-border bg-card/80 backdrop-blur-sm">
              <div className="flex items-center gap-3">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setSidebarOpen(prev => !prev)}
                      className="h-9 w-9 rounded-xl"
                    >
                      {sidebarOpen ? <VscChevronLeft className="h-4 w-4" /> : <VscChevronRight className="h-4 w-4" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    <p>{sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}</p>
                  </TooltipContent>
                </Tooltip>
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-xl bg-primary/20 flex items-center justify-center shadow-lg shadow-primary/10">
                    <VscTerminal className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <h1 className="text-base font-bold tracking-tight text-foreground">SRE Agent</h1>
                    <p className="text-xs text-muted-foreground tracking-tight">Site Reliability Engineering Assistant</p>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {/* Sample Data Toggle */}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Sample Data</span>
                  <button
                    onClick={() => setSampleDataOn(prev => !prev)}
                    className={cn(
                      'relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-200',
                      sampleDataOn ? 'bg-primary' : 'bg-muted'
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-md transition-transform duration-200',
                        sampleDataOn ? 'translate-x-[18px]' : 'translate-x-[2px]'
                      )}
                    />
                  </button>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={createNewConversation}
                      className="h-9 w-9 rounded-xl"
                    >
                      <VscAdd className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>New Chat</p>
                  </TooltipContent>
                </Tooltip>
              </div>
            </header>

            {/* Chat body */}
            <div className="flex-1 overflow-y-auto">
              {activeMessages.length === 0 && !isLoading ? (
                /* ==================== WELCOME STATE ==================== */
                <div className="h-full flex flex-col items-center justify-center px-4">
                  <div className="max-w-lg w-full text-center">
                    <div className="mx-auto h-16 w-16 rounded-2xl bg-primary/15 flex items-center justify-center shadow-xl shadow-primary/10 mb-6">
                      <VscTerminal className="h-8 w-8 text-primary" />
                    </div>
                    <h2 className="text-2xl font-bold tracking-tight text-foreground mb-2">SRE Agent</h2>
                    <p className="text-sm text-muted-foreground mb-8 leading-relaxed max-w-sm mx-auto">
                      Your AI-powered Site Reliability Engineering assistant. Analyze incidents, draft postmortems, manage error budgets, and create runbooks.
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      {suggestedPrompts.map((prompt) => {
                        const IconComp = prompt.icon
                        return (
                          <button
                            key={prompt.text}
                            onClick={() => sendMessage(prompt.text)}
                            className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-card border border-border text-sm text-foreground hover:bg-secondary hover:shadow-lg hover:border-primary/30 transition-all duration-200 text-left group"
                          >
                            <IconComp className="h-5 w-5 text-primary flex-shrink-0 group-hover:scale-110 transition-transform" />
                            <span className="tracking-tight">{prompt.text}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                /* ==================== MESSAGES ==================== */
                <div className="max-w-3xl mx-auto w-full px-4 py-6 space-y-6">
                  {activeMessages.map((msg) => (
                    <div key={msg.id} className={cn('flex', msg.role === 'user' ? 'justify-end' : 'justify-start')}>
                      {msg.role === 'user' ? (
                        /* User message */
                        <div className="max-w-[80%]">
                          <div className="bg-primary text-primary-foreground px-4 py-3 rounded-2xl rounded-br-md shadow-lg shadow-primary/20">
                            <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                          </div>
                          <p className="text-xs text-muted-foreground mt-1.5 text-right">{formatTime(msg.timestamp)}</p>
                        </div>
                      ) : (
                        /* Assistant message */
                        <div className="max-w-[90%] w-full">
                          <div className="flex items-start gap-3">
                            <div className="h-7 w-7 rounded-lg bg-primary/15 flex items-center justify-center flex-shrink-0 mt-0.5 shadow-md shadow-primary/10">
                              <VscTerminal className="h-3.5 w-3.5 text-primary" />
                            </div>
                            <div className="flex-1 min-w-0">
                              {msg.isError ? (
                                <div className="bg-destructive/10 border border-destructive/20 px-4 py-3 rounded-2xl rounded-tl-md">
                                  <div className="flex items-center gap-2 mb-1">
                                    <HiOutlineExclamationTriangle className="h-4 w-4 text-destructive" />
                                    <span className="text-xs font-semibold text-destructive">Error</span>
                                  </div>
                                  <p className="text-sm text-destructive/90">{msg.content}</p>
                                  <button
                                    onClick={() => {
                                      const lastUserMsg = activeMessages.filter(m => m.role === 'user').pop()
                                      if (lastUserMsg) {
                                        setConversations(prev =>
                                          prev.map(c => c.id === activeConversationId
                                            ? { ...c, messages: c.messages.filter(m => m.id !== msg.id) }
                                            : c
                                          )
                                        )
                                        sendMessage(lastUserMsg.content)
                                      }
                                    }}
                                    className="mt-2 text-xs text-primary hover:text-primary/80 font-medium underline underline-offset-2"
                                  >
                                    Retry
                                  </button>
                                </div>
                              ) : (
                                <div className="bg-card border border-border px-4 py-3 rounded-2xl rounded-tl-md shadow-lg">
                                  {renderMarkdown(msg.content)}
                                  <div className="flex items-center justify-between mt-3 pt-2 border-t border-border">
                                    <p className="text-xs text-muted-foreground">{formatTime(msg.timestamp)}</p>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <button
                                          onClick={() => handleCopyMessage(msg.id, msg.content)}
                                          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors p-1 rounded-lg hover:bg-secondary"
                                        >
                                          {copiedMessageId === msg.id ? (
                                            <>
                                              <VscCheck className="h-3.5 w-3.5 text-green-400" />
                                              <span className="text-green-400">Copied</span>
                                            </>
                                          ) : (
                                            <>
                                              <VscCopy className="h-3.5 w-3.5" />
                                              <span>Copy</span>
                                            </>
                                          )}
                                        </button>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        <p>Copy response</p>
                                      </TooltipContent>
                                    </Tooltip>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Loading indicator */}
                  {isLoading && (
                    <div className="flex justify-start">
                      <div className="max-w-[90%] w-full">
                        <div className="flex items-start gap-3">
                          <div className="h-7 w-7 rounded-lg bg-primary/15 flex items-center justify-center flex-shrink-0 mt-0.5 shadow-md shadow-primary/10">
                            <VscTerminal className="h-3.5 w-3.5 text-primary animate-pulse" />
                          </div>
                          <div className="bg-card border border-border px-4 py-3 rounded-2xl rounded-tl-md shadow-lg">
                            <TypingIndicator />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* ==================== INPUT BAR ==================== */}
            <div className="flex-shrink-0 border-t border-border bg-card/80 backdrop-blur-sm p-4">
              <div className="max-w-3xl mx-auto">
                <div className="flex items-end gap-3 bg-secondary border border-border rounded-2xl p-2 shadow-xl transition-all focus-within:ring-2 focus-within:ring-ring focus-within:border-primary/50">
                  <textarea
                    ref={textareaRef}
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Ask about incidents, postmortems, SLOs, runbooks..."
                    disabled={isLoading}
                    rows={1}
                    className="flex-1 bg-transparent border-0 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none resize-none py-2 px-2 max-h-40 leading-relaxed disabled:opacity-50"
                  />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        onClick={() => sendMessage()}
                        disabled={isLoading || !inputValue.trim()}
                        size="icon"
                        className="h-9 w-9 rounded-xl flex-shrink-0 shadow-lg"
                      >
                        <VscSend className="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>Send message (Enter)</p>
                    </TooltipContent>
                  </Tooltip>
                </div>
                <p className="text-xs text-muted-foreground text-center mt-2">
                  Press Enter to send, Shift+Enter for new line
                </p>
              </div>
            </div>
          </div>
        </div>
      </TooltipProvider>
    </ErrorBoundary>
  )
}
