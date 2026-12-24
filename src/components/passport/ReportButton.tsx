// "Contact workshop" and "Report an error" links (service-passport task 12). Both are plain
// links to a click-to-chat address for the workshop's number only, with the project's own neutral
// chat-bubble icon. Never the WhatsApp mark, its green, or a phone shape.
import { ChatIcon } from '../icons'
export function ContactButton({ href }: { href: string }) {
  return (
    <a className="passport-btn passport-btn--solid" href={href} target="_blank" rel="noopener noreferrer">
      <ChatIcon size={24} />
      <span>Contact workshop</span>
    </a>
  )
}
export default function ReportButton({ href, entry = false }: { href: string; entry?: boolean }) {
  return (
    <a className={`passport-btn ${entry ? 'passport-btn--entry' : 'passport-btn--outline'}`} href={href} target="_blank" rel="noopener noreferrer">
      <ChatIcon size={24} />
      <span>Report an error</span>
    </a>
  )
}
