import { Tabs } from 'expo-router/js-tabs';
import { Bell, Inbox, Laptop, User, Users } from 'lucide-react-native';

import { useWorkspace } from '@/data';
import { useTabOptions } from '@/features/tab-options';

/** The support team's places: the inbox, the people, the equipment, the alerts and the account. */
export default function StaffTabs() {
  const unread = useWorkspace().data?.alertsPage.unreadCount ?? 0;
  return (
    <Tabs screenOptions={useTabOptions()}>
      <Tabs.Screen
        name="bandeja"
        options={{ title: 'Bandeja', tabBarIcon: ({ color }) => <Inbox size={22} color={color} /> }}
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
        name="alertas"
        options={{
          title: 'Avisos',
          tabBarBadge: unread ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarAccessibilityLabel: unread ? `Avisos: ${unread} sin leer` : 'Avisos',
          tabBarIcon: ({ color }) => <Bell size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="perfil"
        options={{ title: 'Cuenta', tabBarIcon: ({ color }) => <User size={22} color={color} /> }}
      />
    </Tabs>
  );
}
