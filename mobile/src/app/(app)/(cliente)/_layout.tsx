import { Tabs } from 'expo-router/js-tabs';
import { House, Laptop, MessageSquare, User } from 'lucide-react-native';

import { useTabOptions } from '@/features/tab-options';

/** The client's four places: home, their tickets, their equipment and their account. */
export default function ClientTabs() {
  return (
    <Tabs screenOptions={useTabOptions()}>
      <Tabs.Screen
        name="inicio"
        options={{ title: 'Inicio', tabBarIcon: ({ color }) => <House size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="tickets"
        options={{ title: 'Mis tickets', tabBarIcon: ({ color }) => <MessageSquare size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="equipos"
        options={{ title: 'Equipos', tabBarIcon: ({ color }) => <Laptop size={22} color={color} /> }}
      />
      <Tabs.Screen
        name="cuenta"
        options={{ title: 'Cuenta', tabBarIcon: ({ color }) => <User size={22} color={color} /> }}
      />
    </Tabs>
  );
}
