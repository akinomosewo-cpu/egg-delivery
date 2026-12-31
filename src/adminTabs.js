// The admin screens load after the app has opened, so drivers never wait for
// maps and reports they don't use.
import { lazy } from "react";

const files = {
  AdminPlan: () => import("./components/AdminPlan"),
  AdminDashboard: () => import("./components/AdminDashboard"),
  AdminManage: () => import("./components/AdminManage"),
  AdminReports: () => import("./components/AdminReports"),
  AdminMissingCrates: () => import("./components/AdminMissingCrates"),
  AdminDayList: () => import("./components/AdminDayList"),
  AdminMap: () => import("./components/AdminMap"),
  AdminStock: () => import("./components/AdminStock"),
  ActivityLogTable: () => import("./components/ActivityLogTable"),
  AdminBalances: () => import("./components/AdminBalances"),
  AdminCalendar: () => import("./components/AdminCalendar"),
  AdminWarehouseAttendance: () => import("./components/AdminWarehouseAttendance"),
  AdminReceipts: () => import("./components/AdminReceipts"),
};

// Gets them all ready in the background (and into the website's offline copy)
export const loadAdminTabs = () => Promise.all(Object.values(files).map((get) => get()));

export const AdminPlan = lazy(files.AdminPlan);
export const AdminDashboard = lazy(files.AdminDashboard);
export const AdminManage = lazy(files.AdminManage);
export const AdminReports = lazy(files.AdminReports);
export const AdminMissingCrates = lazy(files.AdminMissingCrates);
export const AdminDayList = lazy(files.AdminDayList);
export const AdminMap = lazy(files.AdminMap);
export const AdminStock = lazy(files.AdminStock);
export const ActivityLogTable = lazy(files.ActivityLogTable);
export const AdminBalances = lazy(files.AdminBalances);
export const AdminCalendar = lazy(files.AdminCalendar);
export const AdminWarehouseAttendance = lazy(files.AdminWarehouseAttendance);
export const AdminReceipts = lazy(files.AdminReceipts);
