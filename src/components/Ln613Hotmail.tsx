import { onMount, onCleanup, For, Show } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import { hotmailStore, hotmailStoreActions } from '../stores/hotmailStore'
import type { ArchivedEmail, EmailAddress } from '../utils/api'
import './Ln613Hotmail.css'

const fmtDate = (d: string) => (d ? new Date(d).toLocaleString() : '')
const fmtAddr = (a?: EmailAddress) => (a?.name ? `${a.name} <${a.address || ''}>` : a?.address || '')
const fmtAddrs = (arr?: EmailAddress[]) => (arr || []).map(fmtAddr).filter(Boolean).join(', ')

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const bodyDoc = () => {
  const sel = hotmailStore.selected
  if (!sel) return ''
  if (sel.bodyContentType === 'html') return hotmailStore.bodyHtml
  return `<pre style="white-space:pre-wrap;word-wrap:break-word;font-family:sans-serif;padding:12px;margin:0">${escapeHtml(hotmailStore.bodyHtml)}</pre>`
}

const EmailRow = (props: { email: ArchivedEmail }) => (
  <div class="hm-row" onClick={() => hotmailStoreActions.openEmail(props.email)}>
    <div class="hm-row-from">{fmtAddr(props.email.from) || '(unknown)'}</div>
    <div class="hm-row-main">
      <div class="hm-row-subject">
        {props.email.subject || '(no subject)'}
        <Show when={props.email.hasAttachments}>
          <span class="hm-attach" title="has attachments"> 📎</span>
        </Show>
      </div>
      <div class="hm-row-preview">{props.email.bodyPreview}</div>
    </div>
    <div class="hm-row-date">{fmtDate(props.email.date)}</div>
  </div>
)

const EmailDialog = () => (
  <Show when={hotmailStore.selected}>
    {(email) => (
      <div class="hm-overlay" onClick={hotmailStoreActions.closeEmail}>
        <div class="hm-dialog" onClick={(e) => e.stopPropagation()}>
          <button class="hm-close" onClick={hotmailStoreActions.closeEmail}>
            ✕
          </button>
          <h2 class="hm-dialog-subject">{email().subject || '(no subject)'}</h2>
          <div class="hm-dialog-meta">
            <div><span class="hm-label">From:</span> {fmtAddr(email().from)}</div>
            <div><span class="hm-label">To:</span> {fmtAddrs(email().to)}</div>
            <Show when={email().cc && email().cc.length > 0}>
              <div><span class="hm-label">Cc:</span> {fmtAddrs(email().cc)}</div>
            </Show>
            <div><span class="hm-label">Date:</span> {fmtDate(email().date)}</div>
          </div>

          <Show when={email().attachments && email().attachments.length > 0}>
            <div class="hm-attachments">
              <span class="hm-label">Attachments:</span>
              <For each={email().attachments}>
                {(a) => (
                  <Show when={a.cloudinaryUrl} fallback={<span class="hm-att-missing">{a.name} (not archived)</span>}>
                    <a class="hm-att-link" href={a.cloudinaryUrl!} target="_blank" rel="noopener noreferrer">
                      {a.name}
                    </a>
                  </Show>
                )}
              </For>
            </div>
          </Show>

          <div class="hm-body">
            <Show when={!hotmailStore.bodyLoading} fallback={<div class="hm-body-status">Loading body from Cloudinary…</div>}>
              <Show
                when={!hotmailStore.bodyError}
                fallback={<div class="hm-body-status hm-error">{hotmailStore.bodyError}</div>}
              >
                <Show
                  when={email().bodyUrl}
                  fallback={<div class="hm-body-status">No body archived for this email.</div>}
                >
                  <iframe class="hm-body-frame" srcdoc={bodyDoc()} sandbox="allow-popups" title="email body" />
                </Show>
              </Show>
            </Show>
          </div>
        </div>
      </div>
    )}
  </Show>
)

export const Ln613Hotmail = () => {
  const navigate = useNavigate()
  let sentinel: HTMLDivElement | undefined

  onMount(() => {
    hotmailStoreActions.init()
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) hotmailStoreActions.loadMore()
      },
      { rootMargin: '300px' },
    )
    if (sentinel) observer.observe(sentinel)
    onCleanup(() => observer.disconnect())
  })

  return (
    <div class="hm">
      <div class="hm-header">
        <button class="hm-back" onClick={() => navigate('/')}>
          ‹
        </button>
        <h1 class="hm-title">ln613 hotmail</h1>
        <input
          class="hm-search"
          type="text"
          placeholder="Search subject, sender, preview…"
          value={hotmailStore.search}
          onInput={(e) => hotmailStoreActions.setSearch(e.currentTarget.value)}
        />
      </div>

      <Show when={hotmailStore.error}>
        <div class="hm-status hm-error">{hotmailStore.error}</div>
      </Show>

      <div class="hm-list">
        <For each={hotmailStore.emails}>{(email) => <EmailRow email={email} />}</For>

        <Show when={hotmailStore.loading}>
          <div class="hm-status">Loading…</div>
        </Show>
        <Show when={!hotmailStore.loading && hotmailStore.emails.length === 0 && !hotmailStore.error}>
          <div class="hm-status">No emails found.</div>
        </Show>
        <Show when={hotmailStore.loadingMore}>
          <div class="hm-status">Loading more…</div>
        </Show>

        <div ref={sentinel} class="hm-sentinel" />
      </div>

      <EmailDialog />
    </div>
  )
}
