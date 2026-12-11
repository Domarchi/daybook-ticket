import { Tabs } from 'expo-router/js-tabs';
import { Inbox, Laptop, LayoutDashboard, User, Users } from 'lucide-react-native';

import { useTabOptions } from '@/features/tab-options';

/** The support team's places: the inbox, the summary, the people, the equipment and the account. Alerts open from
 * the bell on the inbox, as on the client's home. */
export default function StaffTabs() {
  return (
    <Tabs screenOptions={useTabOptions()}>
      <Tabs.Screen
        name="bandeja"
        options={{ title: 'Bandeja', tabBarIcon: ({ color }) => <Inbox size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="resumen"
        options={{ title: 'Resumen', tabBarIcon: ({ color }) => <LayoutDashboard size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="personas"
        options={{ title: 'Personas', tabBarIcon: ({ color }) => <Users size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="inventario"
        options={{ title: 'Inventario', tabBarIcon: ({ color }) => <Laptop size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="perfil"
        options={{ title: 'Cuenta', tabBarIcon: ({ color }) => <User size={22} color={color} /> }}
      />
    </Tabs>
  );
}
