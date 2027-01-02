// RichNation Global Limited — Staff Portal API (Cloudflare Worker).
import { json, HttpError, verifySig, signingSecret } from './lib.js';
import { pushKeysMatch } from './push.js';
import { serveStatic } from './static.js';
import * as security from './handlers/security.js';
import { authenticate } from './auth.js';
import { runScheduled } from './cron.js';
import * as core from './handlers/core.js';
import * as approvals from './handlers/approvals.js';
import * as activity from './handlers/activity.js';
import * as look from './handlers/look.js';
import * as fx from './handlers/fx.js';
import * as chatlook from './handlers/chatlook.js';
import * as chatmonitor from './handlers/chatmonitor.js';
import * as designs from './handlers/designs.js';
import * as removemoney from './handlers/removemoney.js';
import * as word from './handlers/word.js';
import * as fun from './handlers/fun.js';
import * as reports from './handlers/reports.js';
import * as mainacct from './handlers/mainaccount.js';
import * as wallet from './handlers/wallet.js';
import * as airtime from './handlers/airtime.js';
import * as disc from './handlers/discipline.js';
import * as people from './handlers/people.js';
import * as comms from './handlers/comms.js';
import * as files from './handlers/files.js';
import * as profile from './handlers/profile.js';
import * as staffdelete from './handlers/staffdelete.js';
import * as summary from './handlers/summary.js';
import * as pending from './handlers/pending.js';
import * as meetings from './handlers/meetings.js';
import * as channels from './handlers/channels.js';
import * as payslip from './handlers/payslip.js';
import * as idcard from './handlers/idcard.js';
import * as celebrations from './handlers/celebrations.js';
import * as loans from './handlers/loans.js';
import * as training from './handlers/training.js';
import * as kpis from './handlers/kpis.js';
import * as guarantors from './handlers/guarantors.js';
import * as offboarding from './handlers/offboarding.js';
import * as assets from './handlers/assets.js';
import * as rota from './handlers/rota.js';
import * as awards from './handlers/awards.js';
import * as voice from './handlers/voice.js';
import * as exportx from './handlers/export.js';
import * as access from './handlers/access.js';
import { noteForbidden } from './guard.js';
import * as release from './release.js';
import { assistant } from './handlers/assistant.js';
import * as dir from './handlers/directives.js';
import * as inv from './handlers/investors.js';
import * as suggestions from './handlers/suggest.js';

export { ChatHub } from './hub.js';

// [method, path pattern, handler, options]
const R = [
  // session & profile
  ['POST', '/api/session', core.session],
  ['PUT', '/api/me/pin', security.setPin],
  ['GET', '/api/me/profile-form', profile.myProfileForm],
  ['PUT', '/api/me/profile-form', profile.saveMyProfileForm],
  ['GET', '/api/admin/profile-fields', profile.listFields],
  ['PUT', '/api/admin/profile-fields', profile.saveFields],
  ['GET', '/api/admin/staff/:id/profile', profile.staffProfileAnswers],
  ['POST', '/api/me/pin/reset', security.resetPin],
  ['POST', '/api/me/devices/forget', security.forgetDevices],
  ['GET', '/api/me', core.me],
  ['PUT', '/api/me', core.updateMe],
  ['POST', '/api/me/bank', core.requestBankChange],
  ['POST', '/api/me/signout-all', core.signOutAll],
  ['GET', '/api/me/logins', core.loginHistory],
  ['POST', '/api/mfa/setup', security.mfaSetup],
  ['POST', '/api/mfa/verify', security.mfaVerify],
  ['POST', '/api/me/password-changed', security.passwordChanged],
  ['POST', '/api/me/password-sync', security.passwordSync],
  ['GET', '/api/push/config', dir.pushConfig],
  ['POST', '/api/push/subscribe', dir.pushSubscribe],
  ['POST', '/api/push/unsubscribe', dir.pushUnsubscribe],
  ['POST', '/api/push/test', dir.pushTest],
  ['GET', '/api/inbox', dir.myDirectives],
  ['POST', '/api/inbox/:id/read', dir.readDirective],
  ['POST', '/api/inbox/:id/done', dir.doneDirective],
  ['GET', '/api/admin/messages', dir.listDirectivesAdmin],
  ['POST', '/api/admin/messages', dir.createDirective],
  ['GET', '/api/admin/messages/:id', dir.getDirectiveAdmin],
  ['PUT', '/api/admin/messages/:id', dir.editDirective],
  ['GET', '/api/admin/investors', inv.listAll],
  ['GET', '/api/admin/investors/export', inv.exportXlsx],
  ['GET', '/api/admin/investors/history', inv.history],
  ['POST', '/api/admin/investors', inv.createInvestor],
  ['PUT', '/api/admin/investors/:id', inv.updateInvestor],
  ['DELETE', '/api/admin/investors/:id', inv.deleteInvestor],
  ['POST', '/api/admin/clients', inv.createClient],
  ['PUT', '/api/admin/clients/:id', inv.updateClient],
  ['DELETE', '/api/admin/clients/:id', inv.deleteClient],
  ['POST', '/api/admin/clients/:id/payment', inv.clientPayment],
  ['GET', '/api/admin/staff/:id/password', security.viewPassword],
  ['POST', '/api/admin/suggest', suggestions.suggest],
  ['GET', '/api/admin/job-titles', suggestions.jobTitles],
  ['GET', '/api/dashboard', core.dashboard],
  ['GET', '/api/directory', core.directory],
  ['GET', '/api/departments', core.listDepartments],
  ['GET', '/api/policy', core.getPolicy],
  ['POST', '/api/policy/accept', core.acceptPolicy],
  ['GET', '/api/notifications', core.listNotifications],
  ['POST', '/api/notifications/read', core.readNotifications],
  ['GET', '/api/unread', comms.unreadCount],
  ['GET', '/api/admin/pending', pending.pendingCounts],
  ['GET', '/api/meetings', meetings.listMeetings],
  ['GET', '/api/meetings/now', meetings.meetingsNow],
  ['GET', '/api/meetings/:id', meetings.getMeeting],
  ['POST', '/api/meetings/:id/join', meetings.joinMeeting],
  ['POST', '/api/meetings/:id/publish', meetings.publishTracks],
  ['POST', '/api/meetings/:id/unpublish', meetings.unpublishTracks],
  ['POST', '/api/meetings/:id/pull', meetings.pullTracks],
  ['POST', '/api/meetings/:id/renegotiate', meetings.renegotiate],
  ['POST', '/api/meetings/:id/close', meetings.closeTracks],
  ['POST', '/api/meetings/:id/state', meetings.roomState],
  ['POST', '/api/meetings/:id/leave', meetings.leaveMeeting],
  ['POST', '/api/admin/meetings', meetings.createMeeting],
  ['POST', '/api/admin/meetings/:id/cancel', meetings.cancelMeeting],
  ['POST', '/api/admin/meetings/:id/start', meetings.startMeeting],
  ['POST', '/api/admin/meetings/:id/end', meetings.endMeeting],
  ['POST', '/api/admin/meetings/:id/mute-all', meetings.muteAll],
  ['POST', '/api/admin/meetings/:id/remove', meetings.removeParticipant],
  ['GET', '/api/admin/meetings/:id/attendance', meetings.attendance],
  ['GET', '/api/admin/channels', channels.listChannels],
  ['POST', '/api/admin/channels', channels.createChannel],
  ['PUT', '/api/admin/channels/:id', channels.updateChannel],
  ['DELETE', '/api/admin/channels/:id', channels.deleteChannel],
  ['GET', '/api/admin/channels/:id/history', channels.channelHistory],
  ['POST', '/api/admin/company-worth', channels.setWorth],

  // reports
  ['GET', '/api/reports', reports.listMyReports],
  ['POST', '/api/reports', reports.createReport],
  ['GET', '/api/reports/:id', reports.getReport],
  ['PUT', '/api/reports/:id', reports.updateReport],
  ['DELETE', '/api/reports/:id', reports.deleteDraft],
  ['POST', '/api/reports/:id/submit', reports.submitReport],

  // wallet
  ['GET', '/api/wallet', wallet.myWallet],
  ['GET', '/api/airtime', airtime.airtimeHome],
  ['GET', '/api/airtime/plans', airtime.dataPlans],
  ['POST', '/api/airtime/buy', airtime.buyAirtime],
  ['GET', '/api/admin/airtime', airtime.adminAirtime],
  ['PUT', '/api/admin/airtime/settings', airtime.saveAirtimeSettings],
  ['PUT', '/api/admin/airtime/keys', airtime.saveVtpassKeys],
  ['DELETE', '/api/admin/airtime/keys', airtime.removeVtpassKeys],
  ['POST', '/api/admin/airtime/:id/check', airtime.checkAirtime],
  ['GET', '/api/revenue', mainacct.myRevenue],
  ['POST', '/api/wallet/withdraw', wallet.requestWithdrawal],
  ['GET', '/api/banks', wallet.listBanks],
  ['GET', '/api/banks/resolve', wallet.resolveBankAccount],
  ['GET', '/api/me/payslips', payslip.myPayslips],
  ['GET', '/api/me/payslip', payslip.myPayslipPdf],
  ['GET', '/api/admin/staff/:id/payslips', payslip.staffPayslips],
  ['GET', '/api/admin/staff/:id/payslip', payslip.staffPayslipPdf],
  ['GET', '/api/me/id-card', idcard.myIdCard],
  ['POST', '/api/admin/staff/:id/id-card', idcard.reissueIdCard],
  ['GET', '/api/celebrations', celebrations.celebrations],
  ['GET', '/api/me/loans', loans.myLoans],
  ['POST', '/api/me/loans', loans.requestLoan],
  ['POST', '/api/me/loans/:id/cancel', loans.cancelLoan],
  ['POST', '/api/me/loans/:id/repay', loans.repayLoan],
  ['GET', '/api/admin/loans', loans.listLoans],
  ['POST', '/api/admin/loans/:id/decide', loans.decideLoan],
  ['GET', '/api/admin/loan-people', loans.loanPeople],
  ['POST', '/api/admin/loan-people/open-advances', loans.openAdvancesForAll],
  ['PUT', '/api/admin/loan-people/:id', loans.setLoanPerson],
  ['POST', '/api/admin/loans/run-reminders', loans.runRemindersRoute],
  ['POST', '/api/me/loans/:id/card', loans.startCardRepay],
  ['POST', '/api/me/loans/verify-card', loans.verifyCardRepay],
  ['GET', '/api/me/expenses', loans.myExpenses],
  ['POST', '/api/me/expenses', loans.claimExpense],
  ['POST', '/api/me/expenses/:id/cancel', loans.cancelExpense],
  ['GET', '/api/admin/expenses', loans.listExpenses],
  ['POST', '/api/admin/expenses/:id/decide', loans.decideExpense],
  ['GET', '/api/me/trainings', training.myTrainings],
  ['GET', '/api/me/trainings/:id', training.myTraining],
  ['POST', '/api/me/trainings/:id/read', training.confirmTraining],
  ['GET', '/api/admin/trainings', training.listTrainings],
  ['POST', '/api/admin/trainings', training.createTraining],
  ['PUT', '/api/admin/trainings/:id', training.updateTraining],
  ['GET', '/api/admin/trainings/:id/readers', training.trainingReaders],
  ['POST', '/api/admin/trainings/:id/remind', training.remindTraining],
  ['GET', '/api/me/kpis', kpis.myKpis],
  ['PUT', '/api/me/kpis/:id', kpis.updateMyKpi],
  ['GET', '/api/admin/kpis', kpis.listKpis],
  ['POST', '/api/admin/kpis', kpis.createKpi],
  ['PUT', '/api/admin/kpis/:id', kpis.updateKpi],
  ['DELETE', '/api/admin/kpis/:id', kpis.deleteKpi],
  ['POST', '/api/admin/kpis/:id/close', kpis.closeKpi],
  // Stage 4: leaving, company items, rota, staff of the month, staff voice, accounts export
  ['GET', '/api/admin/exits', offboarding.listExits],
  ['POST', '/api/admin/exits', offboarding.startExit],
  ['GET', '/api/admin/exits/:id', offboarding.getExit],
  ['POST', '/api/admin/exits/:id/tick', offboarding.tickExit],
  ['POST', '/api/admin/exits/:id/settle', offboarding.settleExit],
  ['POST', '/api/admin/exits/:id/complete', offboarding.completeExit],
  ['POST', '/api/admin/exits/:id/cancel', offboarding.cancelExit],
  ['GET', '/api/admin/exits/:id/letter', offboarding.clearanceLetter],
  ['GET', '/api/me/items', assets.myItems],
  ['POST', '/api/me/items/:id/confirm', assets.confirmItem],
  ['GET', '/api/admin/assets', assets.listAssets],
  ['POST', '/api/admin/assets', assets.createAsset],
  ['PUT', '/api/admin/assets/:id', assets.updateAsset],
  ['GET', '/api/admin/assets/:id/history', assets.assetHistory],
  ['POST', '/api/admin/assets/:id/move', assets.moveAsset],
  ['GET', '/api/admin/staff/:id/items', assets.staffItems],
  ['GET', '/api/rota', rota.myRota],
  ['POST', '/api/rota/swaps', rota.requestSwap],
  ['POST', '/api/rota/swaps/:id/answer', rota.answerSwap],
  ['POST', '/api/rota/swaps/:id/cancel', rota.cancelSwap],
  ['GET', '/api/admin/rota', rota.adminRota],
  ['PUT', '/api/admin/rota', rota.setRota],
  ['POST', '/api/admin/rota/copy', rota.copyWeek],
  ['POST', '/api/admin/rota/publish', rota.publishWeek],
  ['GET', '/api/admin/rota/swaps', rota.listSwaps],
  ['POST', '/api/admin/rota/swaps/:id/decide', rota.decideSwap],
  ['GET', '/api/admin/shifts', rota.listShifts],
  ['POST', '/api/admin/shifts', rota.saveShift],
  ['PUT', '/api/admin/shifts/:id', rota.saveShift],
  ['GET', '/api/awards', awards.listAwards],
  ['GET', '/api/admin/awards/candidates', awards.awardCandidates],
  ['POST', '/api/admin/awards', awards.giveAward],
  ['DELETE', '/api/admin/awards/:id', awards.removeAward],
  ['GET', '/api/suggestions', voice.sharedSuggestions],
  ['GET', '/api/voice/surveys', voice.mySurveys],
  ['GET', '/api/voice/surveys/:id', voice.getSurvey],
  ['POST', '/api/voice/surveys/:id', voice.answerSurvey],
  ['GET', '/api/admin/voice/surveys', voice.listSurveysAdmin],
  ['POST', '/api/admin/voice/surveys', voice.createSurvey],
  ['POST', '/api/admin/voice/surveys/:id/close', voice.closeSurvey],
  ['GET', '/api/admin/voice/surveys/:id/results', voice.surveyResults],
  ['GET', '/api/admin/export', exportx.accountantExport],
  ['GET', '/api/admin/summary', summary.getSummary],
  ['POST', '/api/admin/summary/send', summary.sendSummaryNow],
  ['GET', '/api/admin/salary', wallet.salaryAccounts],
  ['POST', '/api/admin/salary/release', wallet.releaseSalary],
  ['POST', '/api/admin/salary/credit', mainacct.creditSalariesRoute],
  ['GET', '/api/admin/deductions', mainacct.listDeductions],
  ['POST', '/api/admin/deductions', mainacct.createDeduction],
  ['POST', '/api/admin/deductions/:id/decide', mainacct.decideDeduction],
  ['POST', '/api/deductions/:id/appeal', mainacct.appealDeduction],

  // discipline
  ['GET', '/api/rules', disc.listRules],
  ['GET', '/api/strikes', disc.myStrikes],
  ['POST', '/api/strikes/:id/appeal', disc.appealStrike],
  ['GET', '/api/letters', disc.myLetters],
  ['POST', '/api/letters/:id/respond', disc.respondLetter],

  // people
  ['GET', '/api/leave', people.myLeave],
  ['POST', '/api/leave', people.requestLeave],
  ['POST', '/api/leave/:id/cancel', people.cancelLeave],
  ['POST', '/api/attendance', people.clock],
  ['GET', '/api/attendance', people.myAttendance],
  ['POST', '/api/attendance/note', people.clockNote],
  ['GET', '/api/tasks', people.myTasks],
  ['POST', '/api/tasks/:id/status', people.updateTaskStatus],
  ['GET', '/api/performance', people.myPerformance],
  ['GET', '/api/appraisals', people.myAppraisals],
  ['POST', '/api/appraisals', people.submitSelfAppraisal],

  // communication
  ['GET', '/api/chat', comms.listConversations],
  ['POST', '/api/chat/direct', comms.openDirect],
  ['POST', '/api/chat/ticket', comms.chatTicket],
  ['GET', '/api/chat/:id/messages', comms.listMessages],
  ['POST', '/api/chat/:id/messages', comms.sendMessage],
  ['POST', '/api/chat/:id/read', comms.readConversation],
  ['POST', '/api/chat/:id/typing', comms.typing],
  ['POST', '/api/chat/:id/messages/:mid/react', comms.react],
  ['DELETE', '/api/chat/:id/messages/:mid', comms.deleteMessage],
  ['PUT', '/api/chat/:id/messages/:mid', comms.editMessage],
  ['GET', '/api/chat/presence', comms.presence],
  ['GET', '/api/chat/look', chatlook.getChatLook],
  ['PUT', '/api/chat/look', chatlook.saveMyChatLook],
  ['PUT', '/api/admin/chat-look', chatlook.saveCompanyChatLook],
  ['GET', '/api/word/today', word.today],
  ['GET', '/api/admin/word', word.adminOverview],
  ['POST', '/api/admin/word/items', word.addItem],
  ['PUT', '/api/admin/word/items/:id', word.updateItem],
  ['DELETE', '/api/admin/word/items/:id', word.deleteItem],
  ['PUT', '/api/admin/word/settings', word.saveSettings],
  ['POST', '/api/admin/word/send', word.sendNow],
  ['POST', '/api/admin/word/suggest', word.suggestNow],
  ['POST', '/api/admin/word/run', word.runNowRoute],
  ['GET', '/api/fun', fun.feed],
  ['POST', '/api/fun/:id/react', fun.react],
  ['GET', '/api/admin/fun', fun.adminOverview],
  ['POST', '/api/admin/fun/cards', fun.addCard],
  ['PUT', '/api/admin/fun/cards/:id', fun.updateCard],
  ['DELETE', '/api/admin/fun/cards/:id', fun.deleteCard],
  ['POST', '/api/admin/fun/cards/:id/send', fun.sendNow],
  ['PUT', '/api/admin/fun/settings', fun.saveSettings],
  ['POST', '/api/admin/fun/suggest', fun.suggestNow],
  ['POST', '/api/admin/fun/run', fun.runNowRoute],
  ['GET', '/api/admin/staff/:id/money', removemoney.moneySummary],
  ['POST', '/api/admin/staff/:id/remove-money', removemoney.removeMoney],
  ['GET', '/api/designs', designs.myDesigns],
  ['POST', '/api/designs', designs.submitDesign],
  ['GET', '/api/designs/:id', designs.getDesign],
  ['POST', '/api/designs/:id/versions', designs.newVersion],
  ['GET', '/api/admin/designs', designs.listDesigns],
  ['POST', '/api/admin/designs/:id/review', designs.reviewDesign],
  ['GET', '/api/admin/design-brands', designs.getBrands],
  ['PUT', '/api/admin/design-brands', designs.saveBrands],
  ['GET', '/api/admin/chats', chatmonitor.listChats],
  ['GET', '/api/admin/chats/:id', chatmonitor.readChat],
  ['POST', '/api/admin/chats/:id/messages/:mid/purge', chatmonitor.purgeMessage],
  ['GET', '/api/announcements', comms.listAnnouncements],
  ['POST', '/api/announcements/:id/read', comms.readAnnouncement],
  ['GET', '/api/tickets', comms.listTickets],
  ['POST', '/api/tickets', comms.createTicket],
  ['GET', '/api/tickets/:id', comms.getTicket],
  ['POST', '/api/tickets/:id/reply', comms.replyTicket],
  ['POST', '/api/suggestions', voice.sendSuggestion],
  ['POST', '/api/feedback', comms.createFeedback],

  // files & assistant
  ['POST', '/api/files', files.uploadFile],
  ['GET', '/api/files/:id/link', files.fileLink],
  ['POST', '/api/assistant', assistant],

  // ---------- management ----------
  ['GET', '/api/admin/overview', core.adminOverview],
  ['GET', '/api/admin/staff', core.listStaff],
  ['POST', '/api/admin/staff', core.createStaff],
  ['GET', '/api/admin/staff/:id', core.getStaff],
  ['PUT', '/api/admin/staff/:id', core.updateStaff],
  ['PUT', '/api/admin/staff/:id/access', access.setAccess],
  ['POST', '/api/admin/staff/:id/bank', core.decideBankChange],
  ['DELETE', '/api/admin/staff/:id/bank', core.deleteStaffBank],
  ['DELETE', '/api/admin/staff/:id', staffdelete.deleteStaff],
  ['POST', '/api/admin/staff/:id/guarantor-extend', guarantors.extendGuarantorDeadline],
  ['GET', '/api/admin/staff/:id/ledger', wallet.staffLedger],
  ['POST', '/api/admin/staff/:id/reset-password', security.resetStaffPassword],
  ['POST', '/api/admin/staff/:id/reset-mfa', security.resetStaffMfa],
  ['POST', '/api/admin/staff/:id/reset-pin', security.resetStaffPin],
  ['POST', '/api/admin/departments', core.saveDepartment],
  ['DELETE', '/api/admin/departments/:id', core.deleteDepartment],
  ['POST', '/api/admin/positions', core.savePosition],
  ['DELETE', '/api/admin/positions/:id', core.deletePosition],
  ['POST', '/api/presence/ping', activity.ping],
  ['GET', '/api/admin/activity', activity.overview],
  ['GET', '/api/admin/activity/:id', activity.person],
  ['PUT', '/api/admin/look', look.saveLook],
  ['GET', '/api/fx', fx.getFx],
  ['PUT', '/api/me/currency', fx.setMyCurrency],
  ['GET', '/api/admin/fx', fx.listRates],
  ['PUT', '/api/admin/fx', fx.saveRates],
  ['PUT', '/api/admin/staff/:id/salary', fx.setSalary],
  ['GET', '/api/admin/salaries', fx.listSalaries],
  ['PUT', '/api/admin/currency-policy', fx.savePolicy],
  ['PUT', '/api/admin/staff/:id/currency-access', fx.setCurrencyAccess],
  ['PUT', '/api/admin/staff/:id/naira-access', fx.setNairaAccess],
  ['GET', '/api/admin/approval-rules', approvals.getApprovalRules],
  ['PUT', '/api/admin/approval-rules', approvals.saveApprovalRules],
  ['POST', '/api/admin/policy', core.publishPolicy],
  ['GET', '/api/admin/policy/acceptance', core.policyAcceptanceReport],
  ['GET', '/api/admin/settings', core.getSettingsRoute],
  ['PUT', '/api/admin/settings', core.saveSettings],
  ['POST', '/api/admin/payday/run', wallet.runPaydayRoute],
  ['GET', '/api/admin/audit', core.listAudit],

  ['GET', '/api/admin/reports', reports.reviewQueue],
  ['GET', '/api/admin/reports/missing', reports.missingReports],
  ['POST', '/api/admin/reports/:id/review', reports.reviewReport],

  ['GET', '/api/admin/payments', wallet.listPayments],
  ['POST', '/api/admin/payments', wallet.createPayment],
  ['POST', '/api/admin/payments/:id/decide', wallet.decidePayment],
  ['GET', '/api/admin/withdrawals', wallet.listWithdrawals],
  ['POST', '/api/admin/withdrawals/:id/approve', wallet.approveWithdrawal],
  ['POST', '/api/admin/withdrawals/:id/reject', wallet.rejectWithdrawal],
  ['POST', '/api/admin/withdrawals/:id/paid', wallet.markPaid],
  ['POST', '/api/admin/withdrawals/:id/paystack', wallet.payWithPaystack],
  ['POST', '/api/admin/withdrawals/:id/paystack-otp', wallet.paystackOtp],
  ['POST', '/api/admin/withdrawals/:id/paystack-check', wallet.paystackCheck],
  ['POST', '/api/admin/withdrawals/:id/paystack-otp/resend', wallet.paystackResendOtp],
  ['GET', '/api/admin/wallets', wallet.walletOverview],

  ['POST', '/api/admin/rules', disc.saveRule],
  ['GET', '/api/admin/strikes', disc.listStrikes],
  ['POST', '/api/admin/strikes', disc.issueStrike],
  ['POST', '/api/admin/strikes/:id/appeal', disc.decideAppeal],
  ['POST', '/api/admin/strikes/:id/cancel', disc.cancelStrike],
  ['GET', '/api/admin/cases', disc.listCases],
  ['POST', '/api/admin/cases/:id/close', disc.closeCase],
  ['GET', '/api/admin/letters', disc.listLetters],
  ['POST', '/api/admin/letters', disc.issueLetter],

  ['GET', '/api/admin/leave', people.leaveQueue],
  ['GET', '/api/admin/leave/calendar', people.leaveCalendar],
  ['POST', '/api/admin/leave/:id/decide', people.decideLeave],
  ['GET', '/api/admin/attendance', people.attendanceReport],
  ['GET', '/api/admin/office', people.getOffice],
  ['PUT', '/api/admin/office', people.saveOffice],
  ['GET', '/api/admin/tasks', people.teamTasks],
  ['POST', '/api/admin/tasks', people.createTask],
  ['GET', '/api/admin/performance', people.teamPerformance],
  ['GET', '/api/admin/appraisals', people.appraisalQueue],
  ['POST', '/api/admin/appraisals/:id', people.completeAppraisal],

  ['POST', '/api/admin/announcements', comms.createAnnouncement],
  ['GET', '/api/admin/suggestions', voice.listSuggestions],
  ['POST', '/api/admin/suggestions/:id', voice.replySuggestion],
  ['GET', '/api/admin/feedback', comms.listFeedback],

  // public (no login) — protected by their own checks
  ['GET', '/api/f/:id', files.serveFile, { public: true }],
  ['POST', '/api/webhooks/paystack', wallet.paystackWebhook, { public: true }],
  ['POST', '/api/webhooks/paystack-approval', wallet.paystackApproval, { public: true }],
  // guarantors: staff, the guarantor's private link (no login), and management
  ['GET', '/api/me/guarantors', guarantors.myGuarantors],
  ['POST', '/api/me/guarantors/:slot', guarantors.inviteGuarantor],
  ['POST', '/api/me/guarantors/:slot/link', guarantors.guarantorLink],
  ['POST', '/api/me/undertaking', guarantors.signMyUndertaking],
  ['GET', '/api/me/fp', guarantors.myFpChallenge],
  ['POST', '/api/me/fp', guarantors.myFpVerify],
  ['GET', '/api/g', guarantors.guarantorForm, { public: true }],
  ['POST', '/api/g/file', guarantors.guarantorUpload, { public: true }],
  ['PUT', '/api/g', guarantors.guarantorSubmit, { public: true }],
  ['GET', '/api/g/fp', guarantors.guarantorFpChallenge, { public: true }],
  ['POST', '/api/g/fp', guarantors.guarantorFpVerify, { public: true }],
  ['GET', '/api/admin/guarantors', guarantors.listGuarantors],
  ['GET', '/api/admin/guarantors/not-finished', guarantors.notFinished],
  ['POST', '/api/admin/guarantors/remind-all', guarantors.remindAll],
  ['POST', '/api/admin/staff/:id/guarantors/remind', guarantors.remindStaff],
  ['GET', '/api/admin/staff/:id/guarantors', guarantors.staffGuarantors],
  ['POST', '/api/admin/staff/:id/guarantors/:slot', guarantors.adminInviteGuarantor],
  ['POST', '/api/admin/guarantors/:id/link', guarantors.guarantorLink],
  ['POST', '/api/admin/guarantors/:id/decide', guarantors.decideGuarantor],
  ['GET', '/api/admin/guarantor-form', guarantors.getGuarantorForm],
  ['PUT', '/api/admin/guarantor-form', guarantors.saveGuarantorForm],
  ['GET', '/api/verify', idcard.verifyCard, { public: true }],
  // push_ready says only whether phone notifications are set up correctly (no key is shown).
  ['GET', '/api/health', async (request, env) => json({ ok: true, push_ready: await pushKeysMatch(env) }), { public: true }],
  ['GET', '/api/version', release.version, { public: true }],
  ['GET', '/api/version/notes', release.versionNotes],
  ['POST', '/api/auth/failed', security.loginFailed, { public: true }],
  ['GET', '/api/look', look.getLook, { public: true }],
].map(([method, path, handler, opts = {}]) => {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
  return { method, path, re, keys, handler, ...opts };
});

function match(method, pathname) {
  let pathMatched = false;
  for (const r of R) {
    const m = pathname.match(r.re);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = m[i + 1]));
    return { route: r, params };
  }
  return pathMatched ? 'method' : null;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': 'authorization, content-type, x-portal, x-mfa, x-device, x-pin',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-max-age': '86400',
      vary: 'origin',
    };
  }
  return {};
}

async function handleWebSocket(request, env, url) {
  // ticket = "<staffId>.<exp>.<sig>"
  const [staffId, exp, sig] = (url.searchParams.get('ticket') || '').split('.');
  if (!staffId || !exp || Number(exp) < Date.now() / 1000) return new Response('Expired', { status: 401 });
  if (!(await verifySig(signingSecret(env), `ws:${staffId}.${exp}`, sig))) return new Response('Forbidden', { status: 403 });
  const s = await env.DB.prepare("SELECT id FROM staff WHERE id = ? AND status IN ('active','restricted')").bind(Number(staffId)).first();
  if (!s) return new Response('Forbidden', { status: 403 });
  const stub = env.HUB.get(env.HUB.idFromName('hub'));
  return stub.fetch(`https://hub/connect?staff=${s.id}`, request);
}

async function handleApi(request, env, ctx, url) {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  // Block cross-site form posts: state-changing requests must be JSON or file uploads from an allowed origin.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin && !cors['access-control-allow-origin'] && !url.pathname.startsWith('/api/webhooks/')) {
    return json({ error: 'Origin not allowed.' }, 403);
  }
  if (url.pathname === '/api/chat/ws') return handleWebSocket(request, env, url);

  const found = match(request.method, url.pathname);
  if (!found) return json({ error: 'Not found.' }, 404, cors);
  if (found === 'method') return json({ error: 'Method not allowed.' }, 405, cors);

  const { route, params } = found;
  const c = {
    params,
    query: url.searchParams,
    ip: request.headers.get('cf-connecting-ip') || '',
    ua: request.headers.get('user-agent') || '',
    url,
    waitUntil: (p) => ctx.waitUntil(p),
  };
  try {
    if (!route.public) {
      await authenticate(request, env, c, `${route.method} ${route.path}`);
      // "Last seen": updated at most once a minute per person.
      const seen = c.user.last_seen_at ? Date.parse(c.user.last_seen_at.replace(' ', 'T') + 'Z') : 0;
      if (Date.now() - seen > 60_000) ctx.waitUntil(env.DB.prepare("UPDATE staff SET last_seen_at = datetime('now') WHERE id = ?").bind(c.user.id).run().catch(() => {}));
    }
    const res = await route.handler(request, env, c);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  } catch (e) {
    // A staff account trying Management-only actions again and again looks like a stolen account.
    if (e instanceof HttpError && e.status === 403 && c.user?.role === 'staff' && route.path.startsWith('/api/admin/')) {
      await noteForbidden(withWait(env, ctx), c, route.path).catch((x) => console.log('guard', x?.message));
    }
    if (e instanceof HttpError) return json({ error: e.message, code: e.code }, e.status, cors);
    console.log('Unhandled error', route.path, e?.stack || e);
    return json({ error: 'Something went wrong. Please try again.', code: 'server_error' }, 500, cors);
  }
}

// Lets helpers finish background work (like phone notifications) after the reply is sent.
function withWait(env, ctx) {
  const e = Object.create(env);
  e.waitUntil = (p) => ctx.waitUntil(p);
  return e;
}

export default {
  async fetch(request, env, ctx) {
    env = withWait(env, ctx);
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const res = await handleApi(request, env, ctx, url);
      // The app compares this with its own version and offers "Update now" when they differ.
      try { res.headers.set('x-app-version', release.APP_VERSION); } catch { /* headers that cannot change */ }
      if (url.pathname === '/api/session' && res.status === 200) ctx.waitUntil(release.announceRelease(env).catch((e) => console.log('release', e?.message)));
      return res;
    }
    // Everything else is the website (static files).
    return serveStatic(request, url);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(event, withWait(env, ctx)));
  },
};
