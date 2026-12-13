export const PRIVACY_SECTIONS: { id: string; heading: string; paragraphs: string[] }[] = [
  {
    id: 'collect',
    heading: 'What we keep about customers, and why',
    paragraphs: [
      "Your workshop keeps your name, your phone number, your vehicle details (such as make, model and plate number) and your service history in Nineties Auto Care.",
      'We use this to send you service reminders when your vehicle is due, and to keep a clear record of the work done on it.',
    ],
  },
  {
    id: 'consent',
    heading: 'Consent',
    paragraphs: [
      'The workshop asks for your consent before sending you reminders, and asks for each purpose separately.',
      'You can withdraw your consent at any time by telling the workshop, or by replying "stop" to a reminder. When consent is withdrawn, reminders stop.',
    ],
  },
  {
    id: 'access',
    heading: 'Who can see your data',
    paragraphs: [
      "Only staff of your workshop can see your data. Other workshops using Nineties Auto Care cannot see it.",
      "What each person sees depends on their role. Mechanics see the vehicle and its service history, but they cannot see customer names, phone numbers or costs. These limits are enforced in the database itself, not only on the screen.",
    ],
  },
  {
    id: 'passport',
    heading: 'The public vehicle passport page',
    paragraphs: [
      "Each vehicle can have a QR code that opens a public vehicle passport page. This page never shows the owner's name, phone number, email, address, VIN, technician or any costs.",
    ],
  },
  {
    id: 'erasure',
    heading: 'Your data: seeing it, correcting it, and asking for erasure',
    paragraphs: [
      'You have the right to see your data and to ask for it to be corrected. For now, this is done by contacting your workshop and asking them to look it up or fix it on your behalf.',
      'You can ask for your data to be erased. To do this, contact your workshop and ask them to handle the request.',
      "There is not yet a button in the app that erases a customer's data. That tool is still to be built, so the request has to be made through the workshop.",
      'Records are kept while you remain a customer of the workshop. You can ask for them to be erased at any time.',
    ],
  },
  {
    id: 'law',
    heading: 'The law behind this notice',
    paragraphs: [
      'Nineties Auto Care is built with the Nigeria Data Protection Act 2023 in mind.',
      'The demo contains only invented customers, with made-up names, phone numbers and plates. No real customer data is used.',
    ],
  },
  {
    id: 'contact',
    heading: 'Who to contact',
    paragraphs: [
      'For any question about your data, contact your workshop. There is no separate privacy contact yet.',
    ],
  },
]

export default function Privacy() {
  return (
    <article className="privacy" aria-labelledby="privacy-title">
      <p>
        <a className="privacy-back" href="#/">Back to home</a>
      </p>
      <h1 id="privacy-title">Privacy notice</h1>
      <p className="privacy-intro">
        This notice explains, in plain words, what Nineties Auto Care does with customer information.
      </p>
      {PRIVACY_SECTIONS.map((s) => (
        <section key={s.id} className="privacy-section" aria-labelledby={`privacy-${s.id}`}>
          <h2 id={`privacy-${s.id}`} className="privacy-h2">{s.heading}</h2>
          {s.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </section>
      ))}
    </article>
  )
}
