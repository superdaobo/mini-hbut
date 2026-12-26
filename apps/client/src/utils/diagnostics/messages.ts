import { useLocale } from '../app_i18n'

const messages = {
  module:['模块','Module','モジュール'], origin:['来源','Origin','発生元'], any:['全部','All','すべて'], keyword:['搜索摘要、错误码或链路','Search message, error code or trace','概要・エラーコード・トレースを検索'],
  warnings:['只看警告和错误','Warnings and errors only','警告とエラーのみ'], network:['显示网络请求','Show network requests','ネットワーク要求を表示'],
  trace:['链路 ID','Trace ID','トレース ID'], filterTrace:['只看这条链路','Filter by this trace','このトレースのみ'], showDetails:['查看事件详情','View event details','イベント詳細を表示'],
  export:['导出诊断包','Export diagnostics','診断ファイルを保存'], submit:['提交问题报告','Submit a problem report','問題を報告'], close:['关闭','Close','閉じる'],
  message:['问题描述 / 留言','What went wrong?','問題の説明・メッセージ'], placeholder:['请说明在哪个页面、做了什么操作、出现了什么问题','Which page were you on, what did you do, and what happened?','どの画面で、何をしたときに、何が起きましたか？'],
  occurred:['大致发生时间（可选）','Approximate time (optional)','発生日時（任意）'], privacy:['日志已自动脱敏密码、Cookie、令牌与完整学号。请勿在留言中填写个人资料。','Passwords, cookies, tokens and full student IDs are masked. Do not include personal details in your message.','パスワード、Cookie、トークン、学籍番号はマスクされます。個人情報を入力しないでください。'],
  identity:['提交时服务端将核验你的学号身份','The server will verify your student identity on submission','送信時にサーバーが学生の本人確認を行います'],
  needsLogin:['需先登录学号才能提交问题报告','Sign in with your student account to submit a report','送信するには学籍番号でログインしてください'], login:['去登录','Sign in','ログイン'],
  unavailable:['此环境无法验证设备身份。请在最新版 Mini-HBUT 中提交，或导出诊断包。','This environment cannot verify your device. Submit using the latest Mini-HBUT app, or export diagnostics.','この環境では端末を確認できません。最新版アプリで送信するか、診断ファイルを保存してください。'],
  collect:['收集日志','Collecting logs','ログ収集中'], pack:['打包','Packing','圧縮中'], uploading:['学号验证与上传','Verifying and uploading','本人確認・送信中'],
  success:['报告已收到，请将该编号发给管理员以便定位。','Report received. Share this number with the administrator.','報告を受け付けました。この番号を管理者にお知らせください。'], copyNo:['复制编号','Copy report number','報告番号をコピー'],
  copied:['已复制','Copied','コピーしました'], retry:['重试','Retry','再試行'], cannotCopy:['未能复制，请手动选择编号复制。','Could not copy. Select and copy the number manually.','コピーできませんでした。報告番号を選択しコピーしてください。'],
  exportFail:['未能导出，请重试','Export failed. Please try again.','保存できませんでした。再試行してください。'], stillExport:['仍可导出诊断包','You can still export diagnostics','診断ファイルは保存できます'],
  changed:['已切换学号。请确认当前身份后重新提交。','Account changed. Confirm the current identity before retrying.','アカウントが切り替わりました。現在のアカウントを確認して再送信してください。'],
  binding:['设备尚未绑定，请重新登录学号后重试。','Device not bound. Sign in again and retry.','端末が未登録です。再ログインしてください。'],
  revoked:['设备授权已撤销，请重新登录。','Device authorization was revoked. Sign in again.','端末の認証が取り消されました。再ログインしてください。'],
  auth:['学号或设备核验失败，请重新登录并检查系统时间。','Identity verification failed. Sign in again and check the system clock.','本人確認に失敗しました。再ログインし端末時刻を確認してください。'],
  throttle:['提交过于频繁，请稍后重试。','Too many reports. Please try again later.','送信回数が多すぎます。時間を置いて再試行してください。'], large:['报告超过限制，请导出后离线反馈。','Report exceeds size limits. Export and share it offline.','報告が大きすぎます。診断ファイルを保存してください。'],
  failure:['未能提交。请检查网络后重试，或导出诊断包。','Submission failed. Check your connection and retry, or export diagnostics.','送信できませんでした。接続を確認して再試行するか、診断ファイルを保存してください。']
} as const
export type DiagnosticText = keyof typeof messages
export const useDiagnosticText = () => {
  const {locale} = useLocale()
  const dt = (key:DiagnosticText) => messages[key][locale.value==='en'?1:locale.value==='ja'?2:0] ?? messages[key][0]
  return {dt}
}
export const uploadHint = (code:string):DiagnosticText =>
  ({DIAG_SESSION_CHANGED:'changed',DIAG_NO_LOCAL_LOGIN:'needsLogin',DIAG_BINDING_REQUIRED:'binding',DIAG_DEVICE_REVOKED:'revoked',
    DIAG_AUTH_FAILED:'auth',DIAG_UNAVAILABLE:'unavailable',DIAG_PACK_UNAVAILABLE:'unavailable',RATE_LIMITED:'throttle',
    BUNDLE_TOO_LARGE:'large',BUNDLE_EXPAND_TOO_LARGE:'large'} as Record<string,DiagnosticText>)[code] || 'failure'
