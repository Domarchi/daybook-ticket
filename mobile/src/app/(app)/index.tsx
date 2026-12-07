import { Redirect } from 'expo-router';

import { isStaff, useSession } from '@/session';

/** Clients and the support team get different homes. The server still decides what each of them may read. */
export default function RoleHome() {
  const { state } = useSession();
  if (state.status !== 'signed-in') return null;
  return <Redirect href={isStaff(state.workspace.role) ? '/soporte' : '/inicio'} />;
}
