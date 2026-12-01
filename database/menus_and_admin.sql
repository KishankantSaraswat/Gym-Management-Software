SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
BEGIN;
SET session_replication_role = replica;

COPY public.admin_users (id, name, email, password, manager_id, group_id, cr_usr, md_usr, phone, profile_picture, is_active, is_deleted, last_login, reset_password_token, reset_password_expire, fcm_token, created_at, updated_at) FROM stdin;
1	GymHood Admin	admin@gymshood.com	$2b$10$26SMOLJaYeSwL2ZyBRfCtuG2VXHS.Uo8ehnkt5XjBpsfi3ZoCgCqe	\N	1	\N	\N	\N	\N	t	f	2026-12-01 17:58:46.141+05:30	\N	\N	\N	2026-10-16 15:01:14.106+05:30	2026-12-01 17:58:46.141+05:30
\.

COPY public.client_menu_master (id, parent_id, menu_code, menu_name, route, icon, menu_type, sort_order, platform, is_active, created_at, updated_at) FROM stdin;
1	\N	DASHBOARD	Dashboard	/dashboard	\N	sidebar	0	web	t	2026-10-16 15:01:14.11+05:30	2026-10-16 15:01:14.11+05:30
2	\N	GYM_MANAGEMENT	Gym Management	/gyms	\N	sidebar	0	web	t	2026-10-16 15:01:14.113+05:30	2026-10-16 15:01:14.113+05:30
3	\N	USER_MANAGEMENT	User Management	/users	\N	sidebar	0	web	t	2026-10-16 15:01:14.114+05:30	2026-10-16 15:01:14.114+05:30
4	\N	PLAN_MANAGEMENT	Plan Management	/plans	\N	sidebar	0	web	t	2026-10-16 15:01:14.116+05:30	2026-10-16 15:01:14.116+05:30
5	\N	PAYMENT_MANAGEMENT	Payment Management	/payments	\N	sidebar	0	web	t	2026-10-16 15:01:14.118+05:30	2026-10-16 15:01:14.118+05:30
6	\N	ANNOUNCEMENTS	Announcements	/announcements	\N	sidebar	0	web	t	2026-10-16 15:01:14.12+05:30	2026-10-16 15:01:14.12+05:30
7	\N	SETTINGS	Settings	/settings	\N	sidebar	0	web	t	2026-10-16 15:01:14.121+05:30	2026-10-16 15:01:14.121+05:30
\.

COPY public.global_menu_master (id, parent_id, menu_code, menu_name, menu_label, route, icon, menu_type, sort_order, platform, is_active, description, cr_usr, md_usr, created_at, updated_at, is_client_menu) FROM stdin;
1	\N	DASHBOARD	Dashboard	Dashboard	/dashboard	layout-dashboard	sidebar	1	web	t	\N	\N	\N	2026-10-17 00:41:17.162+05:30	2026-10-18 01:06:01.102+05:30	f
19	\N	USERS_ROLES	Users & Roles	Users & Roles	/admin/users-and-roles	users	sidebar	2	web	t	\N	\N	\N	2026-10-18 01:59:49.77+05:30	2026-10-18 01:59:49.77+05:30	f
7	\N	GLOBAL_MENUS	Menu Master	Menu Master	/admin/menus	layers	sidebar	3	web	t	\N	\N	\N	2026-10-18 01:06:01.142+05:30	2026-10-18 01:59:49.795+05:30	f
8	\N	COMPANY_MASTER	Company Master	Company Master	/admin/companies	building	sidebar	4	web	t	\N	\N	\N	2026-10-18 01:06:01.148+05:30	2026-10-18 01:59:49.807+05:30	f
22	\N	COMPANYPERMISSION	Company Permissions	\N	/admin/company-permissions	shield	sidebar	21	web	t	\N	1	1	2026-10-18 07:16:06.187+05:30	2026-10-18 07:19:58.75+05:30	f
23	\N	CLIENT_DASHBOARD	Dashboard Overview	Dashboard	/dashboard	layout-dashboard	sidebar	1	web	t	\N	\N	\N	2026-10-18 07:42:33.224+05:30	2026-10-18 07:42:33.224+05:30	t
24	\N	CLIENT_PROFILE	Facility Profile	Profile	/profile	building	sidebar	2	web	t	\N	\N	\N	2026-10-18 07:42:33.24+05:30	2026-10-18 07:42:33.24+05:30	t
26	\N	CLIENT_PLANS	Membership Plans	Plans	/plans	coins	sidebar	4	web	t	\N	\N	\N	2026-10-18 07:42:33.247+05:30	2026-10-18 07:42:33.247+05:30	t
30	\N	CLIENT_ANNOUNCEMENTS	Announcements	Notices	/announcements	bell	sidebar	8	web	t	\N	\N	\N	2026-10-18 07:42:33.258+05:30	2026-10-18 07:42:33.258+05:30	t
18	\N	ANNOUNCEMENTS	Announcements	Announcements	/admin/announcements	bell	sidebar	15	web	t	\N	\N	\N	2026-10-18 01:06:01.224+05:30	2026-10-18 01:59:49.857+05:30	f
5	19	USER_GROUPS	User Group	User Group	/admin/groups	shield-check	sidebar	1	web	t	\N	\N	\N	2026-10-18 01:06:01.129+05:30	2026-10-18 01:59:49.86+05:30	f
20	19	GROUP_PERMISSIONS	Group Permission	Group Permission	/admin/permissions	key-round	sidebar	2	web	t	\N	\N	\N	2026-10-18 01:59:49.865+05:30	2026-10-18 01:59:49.865+05:30	f
4	19	USER_MASTER	Users	Users	/admin/users	user	sidebar	3	web	t	\N	\N	\N	2026-10-18 01:06:01.113+05:30	2026-10-18 01:59:49.871+05:30	f
21	19	USER_PERMISSIONS	User Permissions	User Permissions	/admin/user-permissions	lock	sidebar	4	web	t	\N	\N	\N	2026-10-18 01:59:49.874+05:30	2026-10-18 01:59:49.874+05:30	f
3	2	MEMBERS_LIST	All Members	\N	/members/list	user-check	sidebar	1	web	f	\N	\N	1	2026-10-17 00:41:17.186+05:30	2026-10-18 05:20:23.685+05:30	f
9	\N	GYM_PARTNERS	Gym Partners	\N	/admin/gyms	dumbbell	sidebar	5	web	f	\N	\N	1	2026-10-18 01:06:01.154+05:30	2026-10-18 05:20:39.492+05:30	f
10	\N	GYM_OWNERS	Gym Owners	\N	/admin/gym-owners	user-check	sidebar	6	web	f	\N	\N	1	2026-10-18 01:06:01.161+05:30	2026-10-18 05:21:25.882+05:30	f
2	\N	MEMBERS	Members Network	\N	/members	users	sidebar	7	web	f	\N	\N	1	2026-10-17 00:41:17.179+05:30	2026-10-18 05:21:45.382+05:30	f
11	\N	LEADS	Leads & Enquiries	\N	/admin/leads	trending-up	sidebar	8	web	f	\N	\N	1	2026-10-18 01:06:01.173+05:30	2026-10-18 05:21:55.934+05:30	f
12	\N	ADMIN_PLANS	Subscription Plans	Subscription Plans	/admin/plans	layers	sidebar	7	web	t	\N	\N	1	2026-10-18 01:06:01.18+05:30	2026-10-18 05:22:03.73+05:30	f
13	\N	SETTLEMENTS	Settlement Requests	\N	/admin/settlements	wallet	sidebar	10	web	f	\N	\N	1	2026-10-18 01:06:01.188+05:30	2026-10-18 05:22:11.493+05:30	f
37	40	ATTENDENCE	Attendence	\N	/attendance	\N	sidebar	36	web	t	\N	1	1	2026-10-30 14:49:19.313+05:30	2026-10-30 17:42:44.577+05:30	t
31	\N	CLIENT_PAYMENT_HISTORY	Transaction History	Billing	/payment-history	file-text	sidebar	9	web	t	\N	\N	\N	2026-10-18 07:42:33.26+05:30	2026-10-18 07:42:33.26+05:30	t
16	\N	TRAINERS	Trainers Directory	\N	/admin/trainers	award	sidebar	13	web	f	\N	\N	1	2026-10-18 01:06:01.209+05:30	2026-10-18 05:22:40.495+05:30	f
27	\N	CLIENT_REVENUE	Revenue Analytics	\N	/revenue	trending-up	sidebar	5	web	f	\N	\N	1	2026-10-18 07:42:33.249+05:30	2026-11-20 14:06:01.883+05:30	t
38	40	REPORT	Attendance Report	\N	/attendance-report	\N	sidebar	37	web	t	\N	1	1	2026-10-30 15:59:23.372+05:30	2026-10-30 17:43:00.513+05:30	t
14	\N	COMMISSION	Commission Settings	\N	/admin/commission	coins	sidebar	11	web	f	\N	\N	1	2026-10-18 01:06:01.195+05:30	2026-10-18 07:51:23.142+05:30	f
39	40	ATTENDANCE SETTINGS	Attendance settings	\N	/attendance-settings	\N	sidebar	38	web	t	\N	1	1	2026-10-30 17:11:42.137+05:30	2026-10-30 17:43:16.978+05:30	t
35	\N	CLIENT_USERS_ROLES	Users & Roles	Users & Roles	/users-and-roles	users	sidebar	3	web	t	\N	\N	\N	2026-10-18 09:00:59.666+05:30	2026-10-18 09:00:59.666+05:30	t
25	35	CLIENT_USER_MASTER	User Master	User Master	/users	user	sidebar	1	web	t	\N	\N	\N	2026-10-18 07:42:33.243+05:30	2026-10-18 09:00:59.682+05:30	t
32	35	CLIENT_USER_GROUPS	Roles & Groups	Roles & Groups	/user-groups	shield	sidebar	2	web	t	\N	\N	\N	2026-10-18 08:58:46.147+05:30	2026-10-18 09:00:59.686+05:30	t
33	35	CLIENT_GROUP_PERMISSIONS	Group Permissions	Group Permissions	/group-permissions	key	sidebar	3	web	t	\N	\N	\N	2026-10-18 08:58:46.153+05:30	2026-10-18 09:00:59.69+05:30	t
34	35	CLIENT_USER_PERMISSIONS	User Permissions	User Permissions	/user-permissions	user-check	sidebar	4	web	t	\N	\N	\N	2026-10-18 08:58:46.157+05:30	2026-10-18 09:00:59.693+05:30	t
15	\N	ATTENDANCE	Attendance Overview	\N	/admin/attendance	check-check	sidebar	12	web	f	\N	\N	1	2026-10-18 01:06:01.202+05:30	2026-10-18 09:47:39.175+05:30	f
36	\N	MEMBERS MASTER	Member Master	\N	/member-master	Users	sidebar	35	web	t	\N	1	1	2026-10-20 17:35:20.339+05:30	2026-10-20 17:38:24.067+05:30	t
40	\N	ATTENDANCE 1	Attendance Management	\N	/attendance-management	\N	sidebar	39	web	t	\N	1	1	2026-10-30 17:42:04.269+05:30	2026-10-30 17:45:43.015+05:30	t
42	\N	WORKOUT-PLANS	Workout Plans	\N	/workout-plans	\N	sidebar	41	web	f	\N	1	1	2026-10-31 23:23:34.081+05:30	2026-11-01 01:06:13.904+05:30	t
43	\N	/WORKOUT-PLANS	Workout	\N	/workout	\N	sidebar	42	web	f	\N	1	1	2026-10-31 23:31:31.823+05:30	2026-11-01 01:06:18.604+05:30	t
45	\N	WORKOUT-MANAGEMENT	Workout Mangement	Workout Mangement	/workout	\N	sidebar	44	web	t	\N	1	\N	2026-11-01 03:34:23.436+05:30	2026-11-01 03:34:23.436+05:30	t
44	45	WORKOUT-TEMPLATES	Workout-templates	\N	/workout-templates	\N	sidebar	43	web	t	\N	1	1	2026-10-31 23:31:58.137+05:30	2026-11-01 03:35:01.966+05:30	t
41	45	EXERCISE LIBRARY	Exercise Library	\N	/exercise-library	\N	sidebar	40	web	t	\N	1	1	2026-10-31 22:16:14.428+05:30	2026-11-01 03:35:38.653+05:30	t
49	\N	PAYMENT-GATEWAYS	Payment-Gateways	Payment-Gateways	/gateways	\N	sidebar	48	web	t	\N	1	\N	2026-11-02 23:09:13.285+05:30	2026-11-02 23:09:13.285+05:30	f
46	49	PROVIDERS	API Providers	\N	/admin/payment-gateways/providers	\N	sidebar	45	web	t	\N	1	1	2026-11-02 23:05:16.438+05:30	2026-11-02 23:09:24.037+05:30	f
47	49	API CONFIGURATION	API Configuration	\N	/admin/payment-gateways/configurations	\N	sidebar	46	web	t	\N	1	1	2026-11-02 23:07:18.881+05:30	2026-11-02 23:09:38.382+05:30	f
48	49	ACCOUNTS	API Accounts	\N	/admin/payment-gateways/accounts	\N	sidebar	47	web	t	\N	1	1	2026-11-02 23:07:47.271+05:30	2026-11-02 23:09:46.799+05:30	f
54	\N	FINANCIAL MANAGEMENT	Financial management	Financial management	/Financial	\N	sidebar	53	web	t	\N	1	\N	2026-11-12 22:39:03.614+05:30	2026-11-12 22:39:03.614+05:30	t
53	54	ACCOUNTING	Accounting	\N	/accounting	\N	sidebar	52	web	t	\N	1	1	2026-11-07 13:23:33.039+05:30	2026-11-12 22:42:15.081+05:30	t
28	\N	CLIENT_CASH_PAYMENTS	Enrollment Requests	\N	/cash-payments	wallet	sidebar	6	web	f	\N	\N	1	2026-10-18 07:42:33.252+05:30	2026-11-20 14:08:33.178+05:30	t
29	\N	CLIENT_ACTIVE_MEMBERS	Active Members	\N	/active-members	user-check	sidebar	7	web	f	\N	\N	1	2026-10-18 07:42:33.255+05:30	2026-11-20 14:08:53.056+05:30	t
55	54	FINANCIAL-OVERVIEW1	Financial Overview	Financial Overview	/financial-overview	\N	sidebar	54	web	t	\N	1	\N	2026-11-12 22:39:58.89+05:30	2026-11-12 22:39:58.89+05:30	t
56	54	INVOICES1	Invoices	Invoices	/invoices	\N	sidebar	55	web	t	\N	1	\N	2026-11-12 22:41:29.46+05:30	2026-11-12 22:41:29.46+05:30	t
52	54	FINANCIAL-COLLECTIONS	Financial-Collections	\N	/financial-collections	\N	sidebar	51	web	t	\N	1	1	2026-11-07 00:00:39.615+05:30	2026-11-12 22:41:58.08+05:30	t
57	54	TAX_MASTER	Tax Master	Tax Master	/tax-master	percent	sidebar	56	web	t	Manage GST and tax slabs for plans and invoices	\N	\N	2026-11-19 22:12:59.146136+05:30	2026-11-19 22:12:59.146136+05:30	t
58	\N	CLIENT_BRANCH_MASTER	Branch Master	Branches	/branches	git-branch	sidebar	2	web	t	Create and manage company gym branches	\N	\N	2026-11-19 23:04:35.133125+05:30	2026-11-19 23:04:35.133125+05:30	t
59	35	CLIENT_BRANCH_PERMISSIONS	Branch Permissions	Branch Permissions	/branch-permissions	shield-check	sidebar	5	web	t	Assign user branch access and per-branch permissions	\N	\N	2026-11-19 23:04:35.133125+05:30	2026-11-19 23:04:35.133125+05:30	t
61	\N	ADMIN_CLIENT_SUBSCRIPTIONS	Subscriptions & Expiry	Subscriptions & Expiry	/admin/subscriptions	shield-check	sidebar	8	web	t	Manage gym company SaaS subscriptions, renewals, quotas and expiry tracking	\N	\N	2026-11-20 08:22:41.070851+05:30	2026-11-20 08:22:41.070851+05:30	f
62	\N	CLIENT_MY_PLAN	My Plan & Billing	My Plan & Billing	/my-plan	credit-card	sidebar	60	web	t	View active SaaS plan, quota usage, renew/upgrade subscription, and download platform GST invoices	\N	\N	2026-11-20 08:22:41.070851+05:30	2026-11-20 08:22:41.070851+05:30	t
17	\N	REPORTS	Platform Revenue	Platform Revenue	/admin/revenue	trending-up	sidebar	9	web	t	\N	\N	1	2026-10-18 01:06:01.216+05:30	2026-10-18 05:22:52.753+05:30	f
\.

SELECT pg_catalog.setval('public.admin_users_id_seq', 1, true);
SELECT pg_catalog.setval('public.client_menu_master_id_seq', 7, true);
SELECT pg_catalog.setval('public.global_menu_master_id_seq', 62, true);
COMMIT;
