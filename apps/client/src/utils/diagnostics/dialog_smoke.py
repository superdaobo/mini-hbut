"""Offline UI smoke: from apps/client run py -3 src/utils/diagnostics/dialog_smoke.py.
Uses installed esbuild, Vue's compiler and Playwright Chromium. No server or external requests.
"""
import gzip
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, Error as BrowserError

BUILD = r"""
const fs=require('node:fs'), esbuild=require('esbuild'), sfc=require('@vue/compiler-sfc'), path=require('node:path');
const single = "import {createApp,h} from 'vue';import Dialog from './src/components/diagnostics/ProblemReportDialog.vue';import {recordDiagnostic} from './src/utils/debug_logger';recordDiagnostic({message:'fixture',data:{token:'TEST-CANARY'}});createApp({render:()=>h(Dialog,{traceId:'aaaaaaaaaaaaaaaa',onLogin:()=>window.didLogin=true})}).mount('#root')";
const settings = "import {createApp,h} from 'vue';import Settings from './src/components/SettingsView.vue';import {recordDiagnostic} from './src/utils/debug_logger';let i=0;window.appendFixture=()=>recordDiagnostic({module:'academic.grades',level:'info',action:'read',phase:'success',trace_id:'aaaaaaaaaaaaaaaa',message:'测试事件 '+(++i),data:{token:'TEST-CANARY',count:1}});for(let j=0;j<70;j++)window.appendFixture();recordDiagnostic({module:'network.http',message:'fixture-http'}); createApp({render:()=>h(Settings,{onBack:()=>window.didLogin=true})}).mount('#root')";
esbuild.build({write:false,bundle:true,alias:{axios:path.resolve('src/utils/axios_adapter.js')},format:'iife',platform:'browser',minify:true,logLevel:'silent',
 define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"','__VUE_OPTIONS_API__':'true','__VUE_PROD_DEVTOOLS__':'false','__VUE_PROD_HYDRATION_MISMATCH_DETAILS__':'false'},
 stdin:{contents:process.argv[1]==="settings"?settings:single,resolveDir:process.cwd()},
 plugins:[{name:'real-dialog',setup(b){b.onLoad({filter:/\.vue$/},a=>{
 if(!/(SettingsView|ProblemReportDialog)\.vue$/.test(a.path))return {contents:'export default {render(){return null}}',loader:'js'};
 const d=sfc.parse(fs.readFileSync(a.path,'utf8')).descriptor;
 if(d.template?.src){d.template.content=fs.readFileSync(path.resolve(path.dirname(a.path),d.template.src),'utf8');delete d.template.src;delete d.template.attrs.src;}

 return {contents:sfc.compileScript(d,{id:'wp2',inlineTemplate:true}).content,loader:'ts',resolveDir:path.dirname(a.path)}
 })}}]}).then(r=>process.stdout.write(r.outputFiles[0].contents)).catch(e=>{console.error(e);process.exitCode=1})
"""
SHIM = """
window.calls=[]; window.didLogin=false; window.copied="";
Object.defineProperty(navigator,"clipboard",{value:{writeText:async value=>{window.copied=value}}});
if (MODE==='demo') localStorage.setItem('hbu_test_account_session','1');
if (MODE!=='web') window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
 window.calls.push({cmd,args});
 if(cmd==='diag_get_runtime_snapshot')return {ok:true,logs:[],diag:{is_logged_in:!['guest','settings'].includes(MODE),student_id_masked:'2510***',platform:'windows',app_version:'1.0.0'}};
 if(cmd==='diag_upload_diagnostic_report'){
   const n=window.calls.filter(x=>x.cmd===cmd).length;
   return n===1?{ok:false,code:'RATE_LIMITED'}:{ok:true,report_no:'R20261226-TEST0001',duplicate:true};
 }
 throw Error('Unexpected mock command: '+cmd)
}};
"""
def main():
    bundle = subprocess.run(["node", "-e", BUILD], capture_output=True, timeout=30)
    if bundle.returncode:
        raise RuntimeError(bundle.stderr.decode("utf-8","replace"))
    panel_bundle=subprocess.run(["node","-e",BUILD,"settings"],capture_output=True,timeout=30)
    if panel_bundle.returncode:
        raise RuntimeError(panel_bundle.stderr.decode("utf-8","replace"))
    css=Path("src/styles/views/settings/diagnostics-and-panels.scoped.css").read_text(encoding="utf-8")
    html = '<meta charset=utf-8><main id="root"></main><script src="/app.js"></script>'
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(headless=True)
        except BrowserError:
            # Reuse the installed Chromium-based Edge instead of installing a browser.
            browser = pw.chromium.launch(channel="msedge", headless=True)
        for mode in (sys.argv[1:] or ("web","demo","guest","native","switch","settings")):
            context = browser.new_context(viewport={"width":375,"height":740}, locale="zh-CN")
            other = []
            def respond(route):
                url = route.request.url
                if url=="https://wp2.test/":
                    route.fulfill(body=html+("<style>"+css+"</style>" if mode=="settings" else ""),content_type="text/html; charset=utf-8")
                elif url=="https://wp2.test/app.js":
                    route.fulfill(body=(panel_bundle if mode=="settings" else bundle).stdout,content_type="text/javascript; charset=utf-8")
                else:
                    other.append(url)
                    route.abort()
            context.route("**/*",respond)
            context.add_init_script(SHIM.replace("MODE",json.dumps(mode)))
            page = context.new_page()
            errors = []
            page.on("pageerror",lambda error:errors.append(str(error)))
            page.on("console",lambda msg:errors.append(msg.text) if msg.type=="error" else None)
            page.set_default_timeout(5000)
            page.goto("https://wp2.test/")
            if mode=="settings":
                page.get_by_role("button",name="调试",exact=True).click()
                shell=page.locator(".debug-shell")
                assert shell.locator("button:visible").count()==2
                assert not shell.get_by_role("searchbox").first.is_visible()
                shell.get_by_role("button",name="复制日志",exact=True).click()
                assert "测试事件" in page.evaluate("window.copied") and "TEST-CANARY" not in page.evaluate("window.copied")
                shell.get_by_text("查看详细运行日志",exact=True).click()
                shell.get_by_text("更多筛选",exact=True).click()
                with page.expect_download() as exported:
                    shell.get_by_role("button",name="导出日志文件").click()
                pack=json.loads(Path(exported.value.path()).read_text(encoding="utf-8"))
                assert exported.value.suggested_filename.endswith(".json") and any(row["data"].get("token")=="***" for row in pack["logs"] if isinstance(row.get("data"),dict))
                panel=page.locator(".debug-log-panel")
                cards=panel.locator(".debug-log-item")
                assert cards.count()==70
                page.get_by_label("显示网络请求").check()
                assert panel.get_by_text("fixture-http",exact=True).is_visible()
                page.get_by_label("显示网络请求").uncheck()
                panel.get_by_role("button",name="测试事件 1",exact=False).first.click()
                assert panel.locator(".diagnostic-detail").is_visible()
                panel.locator(".diagnostic-detail").get_by_role("button",name="只看这条链路").click()
                assert page.get_by_role("searchbox",name="链路 ID").input_value()=="a"*16 and cards.count()==70
                panel.evaluate("(el)=>{el.scrollTop=0}")
                page.evaluate("window.appendFixture()")
                page.wait_for_function("document.querySelectorAll('.debug-log-item').length===71")
                assert panel.locator(".diagnostic-detail").is_visible() and panel.evaluate("el=>el.scrollTop")<60
                page.get_by_role("button",name="直接上传",exact=True).click()
            dialog = page.get_by_role("dialog")
            try:
                dialog.wait_for()
            except BrowserError as exc:
                raise AssertionError((mode,errors,other,page.locator("dialog").count(),page.evaluate("window.calls.map(c=>c.cmd)"))) from exc
            if mode in ("demo","guest","settings"):
                dialog.get_by_text("提交前需要先登录学号",exact=False).wait_for()
                assert not dialog.get_by_role("button",name="直接上传",exact=True).is_visible()
                dialog.get_by_role("button",name="去登录").click()
                assert page.evaluate("window.didLogin")
            if mode=="web":
                dialog.get_by_text("网页版不支持直接上传",exact=False).wait_for()
                assert not dialog.get_by_role("button",name="直接上传",exact=True).is_visible()
                dialog.get_by_role("button",name="复制日志",exact=True).click()
                value=page.evaluate("window.copied")
                assert "TEST-CANARY" not in value and re.search(r'"token"\s*:\s*"\*\*\*"', value)
            if mode in ("native","switch"):
                dialog.get_by_text("2510***",exact=False).wait_for()
                assert dialog.locator("input").count()==0 and "aaaaaaaaaaaaaaaa" not in dialog.inner_text()
                assert dialog.get_by_role("button",name="直接上传",exact=True).is_enabled()
                textarea=dialog.get_by_role("textbox",name="简单说说哪里出了问题（可不填）")
                assert textarea.get_attribute("maxlength")=="2000"
                if mode=="native": textarea.fill("成绩页点击刷新后无响应")
                dialog.get_by_role("button",name="直接上传",exact=True).click()
                dialog.get_by_text("提交过于频繁",exact=False).wait_for()
                assert "RATE_LIMITED" not in dialog.inner_text() and "DIAG_" not in dialog.inner_text()
                if mode=="switch":
                    # Same masked prefix, different local session: do not replay the old bundle.
                    page.evaluate("localStorage.setItem('hbu_username','2510000222')")
                    dialog.get_by_role("button",name="重试上传",exact=True).click()
                    dialog.get_by_text("已切换学号",exact=False).wait_for()
                    assert page.evaluate("window.calls.filter(x=>x.cmd==='diag_upload_diagnostic_report').length")==1
                dialog.get_by_role("button",name="重试上传",exact=True).click()
                dialog.get_by_text("R20261226-TEST0001",exact=True).wait_for()
                assert dialog.get_by_role("button").count()==2
                dialog.get_by_role("button",name="复制编号").click()
                assert page.evaluate("window.copied")=="R20261226-TEST0001"
                assert dialog.get_by_role("button",name="完成").is_visible()
                attempts=page.evaluate("window.calls.filter(x=>x.cmd==='diag_upload_diagnostic_report').map(x=>x.args)")
                assert len(attempts)==2 and attempts[0]["autoVerify"]
                if mode=="native":
                    assert attempts[0]==attempts[1]
                else:
                    assert json.loads(attempts[0]["metaJson"])["client_report_id"]!=json.loads(attempts[1]["metaJson"])["client_report_id"]
                meta=json.loads(attempts[0]["metaJson"])
                body=bytes(attempts[0]["bundleGzBytes"])
                assert meta["occurred_at"] and meta["user_message"]==("成绩页点击刷新后无响应" if mode=="native" else "") and meta["trace_id"]=="a"*16
                assert meta["bundle_sha256"]==hashlib.sha256(body).hexdigest() and b"TEST-CANARY" not in gzip.decompress(body)
            else:
                assert not page.evaluate("window.calls.some(x=>x.cmd==='diag_upload_diagnostic_report')")
            assert not errors and not other, (errors,other)
            context.close()
            print("PASS",mode)
        browser.close()
if __name__=="__main__":
    main()
