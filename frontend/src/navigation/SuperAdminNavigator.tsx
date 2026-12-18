import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { AppTabBar } from '../components/AppTabBar';
import {
  CustomersIcon,
  DashboardIcon,
  MoreIcon,
  UploadIcon,
  UsersIcon,
} from '../components/TabIcons';
import { colors } from '../config/theme';
import { SuperAdminDashboardScreen } from '../screens/superAdmin/SuperAdminDashboardScreen';
import { AdminsScreen } from '../screens/superAdmin/AdminsScreen';
import { CustomersLocalityScreen } from '../screens/shared/CustomersLocalityScreen';
import { ExcelUploadScreen } from '../screens/superAdmin/ExcelUploadScreen';
import { MoreHubScreen } from '../screens/superAdmin/MoreHubScreen';

const Tab = createBottomTabNavigator();

export function SuperAdminTabs() {
  return (
    <Tab.Navigator
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: colors.primaryDark },
        headerTintColor: '#FFFFFF',
        headerTitleStyle: { fontWeight: '800', fontSize: 18 },
      }}>
      <Tab.Screen
        name="Dashboard"
        component={SuperAdminDashboardScreen}
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, focused }) => <DashboardIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Admins"
        component={AdminsScreen}
        options={{
          title: 'Admins',
          tabBarIcon: ({ color, focused }) => <UsersIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Customers"
        component={CustomersLocalityScreen}
        options={{
          title: 'Customers',
          tabBarIcon: ({ color, focused }) => <CustomersIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="ExcelUpload"
        component={ExcelUploadScreen}
        options={{
          title: 'Excel Upload',
          tabBarLabel: 'Upload',
          tabBarIcon: ({ color, focused }) => <UploadIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="More"
        component={MoreHubScreen}
        options={{
          title: 'More',
          tabBarIcon: ({ color, focused }) => <MoreIcon color={color} focused={focused} />,
        }}
      />
    </Tab.Navigator>
  );
}
