// What the customer page shows when the customer could not be loaded (a network problem, or a link
// to a customer who is not in this workshop). Plain words, a retry, and a way back to the list.
// Presentation only, so it can be rendered and tested without a session.
export const CUSTOMER_LOAD_FAILED = "We couldn't open this customer. Check your connection and try again."
export const BACK_TO_LIST = 'Back to list'

export default function CustomerLoadError({ message, onRetry }: { message?: string | null; onRetry: () => void }) {
  return (
    <section className="auth" aria-labelledby="customer-load-error-title">
      <p><a className="auth-link" href="#/customers">&larr; {BACK_TO_LIST}</a></p>
      <h1 id="customer-load-error-title">Customer not available</h1>
      <p className="auth-error" role="alert">{message || CUSTOMER_LOAD_FAILED}</p>
      <button type="button" className="app-tap auth-button" onClick={onRetry}>Try again</button>
    </section>
  )
}
