// Signed-in home route (#/app). Checkpoint E has no queue yet (Spec 3 builds the Pit Wall), so
// this links straight to Customers — the one screen that exists and does real work today.
export default function Home() {
  return (
    <section className="auth" aria-labelledby="home-title">
      <h1 id="home-title">Today's work</h1>
      <p>The reminders queue is coming in a later spec.</p>
      <a className="app-tap auth-button auth-button--primary" href="#/customers">
        Go to Customers
      </a>
    </section>
  )
}
