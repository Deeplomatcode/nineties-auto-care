import type { ReactNode } from 'react'
import Header from './Header'
import Nav from './Nav'
import type { WorkshopRole } from '../workshops'

export default function Layout({
  children,
  workshopName,
  showSettings = true,
  signedIn = false,
  role = null,
}: {
  children?: ReactNode
  workshopName?: string
  showSettings?: boolean
  signedIn?: boolean
  role?: WorkshopRole | null
}) {
  return (
    <>
      <Header workshopName={workshopName} showSettings={showSettings} signedIn={signedIn} />
      {signedIn && <Nav role={role} showSettings={showSettings} />}
      <main className="app-main">{children}</main>
    </>
  )
}
