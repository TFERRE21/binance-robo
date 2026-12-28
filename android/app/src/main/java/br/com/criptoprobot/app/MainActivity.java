package br.com.criptoprobot.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.NumberFormat;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int BG=0xFFF4F6FA,INK=0xFF17233B,GOLD=0xFFF1C550,MUTED=0xFF607084;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private LinearLayout root,content;private TextView feedback;
    private String token,screen="wallet";private int generation=0;
    private static final Locale BR=new Locale("pt","BR");
    private int dp(float n){return (int)(getResources().getDisplayMetrics().density*n+.5f);}
    private TextView text(String s,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextColor(color);t.setTextSize(size);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);return t;}
    private LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private GradientDrawable rounded(int color){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(12));return d;}
    private void space(LinearLayout box,int n){View v=new View(this);box.addView(v,new LinearLayout.LayoutParams(1,dp(n)));}
    private Button button(String label,Runnable action){Button b=new Button(this);b.setText(label);b.setAllCaps(false);b.setTextColor(INK);b.setBackgroundTintList(ColorStateList.valueOf(GOLD));b.setOnClickListener(v->action.run());return b;}
    private void card(String title,String description){LinearLayout c=column();c.setPadding(dp(15),dp(13),dp(15),dp(13));c.setBackground(rounded(Color.WHITE));c.addView(text(title,17,INK,true));space(c,5);c.addView(text(description,14,MUTED,false));content.addView(c,new LinearLayout.LayoutParams(-1,-2));space(content,9);}
    private void message(String s){feedback.setText(s);}
    @Override public void onCreate(Bundle state){super.onCreate(state);PushService.channel(this);token=SessionStore.load(this);if(token==null)loginPage();else{screen=getIntent().getBooleanExtra("alerts",false)?"alerts":"wallet";dashboard();if(SessionStore.prefs(this).getBoolean("push_opt_in",false))syncPush(false);}}
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);if(token!=null){screen="alerts";dashboard();}}
    private void base(String subtitle){
        root=column();root.setBackgroundColor(BG);root.setPadding(dp(16),dp(12),dp(16),dp(12));
        root.setOnApplyWindowInsetsListener((v,insets)->{if(Build.VERSION.SDK_INT>=30){android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());v.setPadding(dp(16)+bars.left,dp(12)+bars.top,dp(16)+bars.right,dp(12)+bars.bottom);}else v.setPadding(dp(16),dp(12)+insets.getSystemWindowInsetTop(),dp(16),dp(12)+insets.getSystemWindowInsetBottom());return insets;});
        root.addView(text("CriptoPro",28,INK,true));root.addView(text(subtitle,13,MUTED,false));space(root,12);
        feedback=text("",13,MUTED,false);root.addView(feedback);space(root,8);
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);content=column();scroll.addView(content);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root);root.requestApplyInsets();
    }
    private void openWeb(String path){startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(Api.BASE+path)));}
    private void loginPage(){
        generation++;base("Entre com a sua conta CriptoPro");
        EditText email=new EditText(this);email.setHint("E-mail");email.setSingleLine(true);email.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);content.addView(email);
        EditText pass=new EditText(this);pass.setHint("Senha");pass.setSingleLine(true);pass.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);content.addView(pass);space(content,10);
        EditText factor=new EditText(this);factor.setHint("Código 2FA ou recuperação");factor.setSingleLine(true);factor.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);factor.setVisibility(View.GONE);content.addView(factor);
        final String installId=installationId();
        Button enter=button("Entrar",()->{
            String e=email.getText().toString().trim(),p=pass.getText().toString();if(e.isEmpty()||p.isEmpty()){message("Informe e-mail e senha.");return;}
            String code=factor.getText().toString().trim();message("Entrando...");final int gen=generation;
            executor.execute(()->{try{JSONObject d=Api.post("/api/auth/login",null,new JSONObject().put("email",e).put("password",p).put("code",code).put("deviceId",installId));String jwt=d.getString("token");SessionStore.save(this,jwt);runOnUiThread(()->{if(gen==generation){token=jwt;pass.setText("");factor.setText("");screen="wallet";dashboard();}});}catch(Exception x){runOnUiThread(()->{if(gen==generation){if(x instanceof Api.Failure&&(((Api.Failure)x).code.equals("MFA_REQUIRED")||((Api.Failure)x).code.equals("MFA_INVALID"))){factor.setVisibility(View.VISIBLE);factor.setText("");factor.requestFocus();}message(error(x));}});}});
        });
        content.addView(enter);content.addView(button("Criar conta ou recuperar senha",()->openWeb("/login.html")));space(content,20);
        card("Conta protegida","O aplicativo consulta o seu painel pela conexão HTTPS. A senha não é armazenada; a sessão é protegida pelo Android Keystore.");
    }
    private String installationId(){String id=SessionStore.prefs(this).getString("security_installation_id",null);if(id==null){id=java.util.UUID.randomUUID().toString();SessionStore.prefs(this).edit().putString("security_installation_id",id).apply();}return id;}
    private void dashboard(){
        generation++;base("Carteira, desempenho e alertas");
        LinearLayout tabs=new LinearLayout(this);tabs.setOrientation(LinearLayout.HORIZONTAL);
        String[] names={"Carteira","Robôs","Alertas"};String[] screens={"wallet","performance","alerts"};
        for(int i=0;i<names.length;i++){final String s=screens[i];Button b=button(names[i],()->{screen=s;dashboard();});if(!s.equals(screen))b.setBackgroundTintList(ColorStateList.valueOf(Color.WHITE));tabs.addView(b,new LinearLayout.LayoutParams(0,dp(48),1));}root.addView(tabs,2);
        content.addView(button("Atualizar",this::refresh));content.addView(button("Abrir painel completo no navegador",()->openWeb("/index.html")));
        if(screen.equals("alerts")){content.addView(button("Ativar notificações Android",()->askPush()));content.addView(button("Testar notificação Android",this::testPush));content.addView(button("Marcar alertas como lidos",this::markRead));}
        LinearLayout data=column();data.setId(1001);content.addView(data);space(content,8);
        content.addView(button("Sair",this::logout));refresh();
    }
    private void refresh(){
        final int gen=++generation;String current=screen,session=token;message("Consultando dados…");
        executor.execute(()->{try{String path=current.equals("wallet")?"/api/panel/insights/portfolio":current.equals("performance")?"/api/panel/insights/performance?days=30":"/api/notifications/inbox";
            JSONObject d=Api.get(path,session);runOnUiThread(()->{if(gen==generation&&token!=null){message("Atualizado");render(current,d);}});
        }catch(Exception e){runOnUiThread(()->{if(gen!=generation)return;if(e instanceof Api.Failure&&((Api.Failure)e).status==401){SessionStore.clear(this);token=null;loginPage();message("Sessão expirada. Entre novamente.");}else{LinearLayout area=findViewById(1001);if(area!=null)area.removeAllViews();message(error(e));}});}});
    }
    private String error(Exception e){return e instanceof Api.Failure?e.getMessage():"Sem conexão com o CriptoPro. Tente novamente.";}
    private String money(JSONObject d,String key){if(d.isNull(key))return "Indisponível";double n=d.optDouble(key,Double.NaN);if(!Double.isFinite(n))return "Indisponível";NumberFormat f=NumberFormat.getNumberInstance(BR);f.setMaximumFractionDigits(2);f.setMinimumFractionDigits(2);return f.format(n)+" USDT";}
    private void render(String current,JSONObject d){
        LinearLayout data=findViewById(1001);if(data==null)return;data.removeAllViews();LinearLayout saved=content;content=data;
        if(current.equals("wallet")){
            card("Saldo das corretoras",money(d,"totalUsdt")+(d.optBoolean("complete")?"":" · Parcial ou indisponível"));
            card("USDT livre",money(d,"freeUsdt")+" · "+d.optInt("readCount")+"/"+d.optInt("activeCount")+" APIs consultadas");
            JSONArray accounts=d.optJSONArray("accounts");if(accounts!=null)for(int i=0;i<accounts.length();i++){JSONObject a=accounts.optJSONObject(i);if(a!=null)card(a.optString("exchange","binance").toUpperCase()+" · "+a.optString("name"),money(a,"totalUsdt")+" · "+(a.optBoolean("read")?"Conectada":a.optString("issue","Não consultada")));}
            JSONArray assets=d.optJSONArray("assets");if(assets!=null)for(int i=0;i<assets.length();i++){JSONObject a=assets.optJSONObject(i);if(a!=null)card(a.optString("asset"),"Quantidade: "+a.optString("total")+" · "+money(a,"valueUsdt"));}
        }else if(current.equals("performance")){
            card("Resultado bruto dos robôs Binance","Operações registradas pelo CriptoPro; antes de taxas. Não é rentabilidade da carteira. Os robôs nas outras corretoras estão no painel gerencial.");
            JSONArray periods=d.optJSONArray("periods");if(periods!=null)for(int i=0;i<periods.length();i++){JSONObject p=periods.optJSONObject(i);if(p!=null)card(p.optInt("days")==1?"Últimas 24h":p.optInt("days")+" dias",money(p,"grossPnl")+(p.optInt("unknown")>0?" (parcial)":"")+" · "+p.optInt("closed")+" operações fechadas");}
            JSONArray robots=d.optJSONArray("robots");if(robots!=null)for(int i=0;i<robots.length();i++){JSONObject r=robots.optJSONObject(i);if(r!=null)card(r.optString("accountName")+" · Robô "+r.optInt("robotId"),money(r,"grossPnl")+" em 30 dias · "+r.optInt("open")+" abertas · "+(r.optBoolean("accountActive")?(r.optBoolean("running")?"Ligado":"Parado"):"API inativa"));}
        }else{
            card("Central de notificações",d.optInt("unread")+" não lidas · histórico de 30 dias");
            JSONArray items=d.optJSONArray("items");if(items!=null)for(int i=0;i<items.length();i++){JSONObject item=items.optJSONObject(i);if(item!=null)card(item.optString("title"),item.optString("created_at")+"\n"+item.optString("body"));}
        }content=saved;
    }
    private boolean firebaseReady(){return !FirebaseApp.getApps(this).isEmpty();}
    private void askPush(){
        if(!firebaseReady()){message("O aplicativo ainda precisa da configuração Firebase.");return;}
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},10);return;}
        syncPush(true);
    }
    @Override public void onRequestPermissionsResult(int code,String[] perms,int[] grants){super.onRequestPermissionsResult(code,perms,grants);if(code==10&&grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED)syncPush(true);else if(code==10)message("Permissão de notificações não concedida.");}
    private void syncPush(boolean feedbackWanted){
        if(!firebaseReady()||token==null)return;
        final String session=token;FirebaseMessaging.getInstance().setAutoInitEnabled(true);
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task->{
            if(!task.isSuccessful()||!session.equals(token)){if(feedbackWanted)message("O Firebase não retornou o identificador.");return;}
            String device=task.getResult();executor.execute(()->{try{Api.post("/api/notifications/native/register",session,new JSONObject().put("token",device));if(session.equals(token)){SessionStore.prefs(this).edit().putBoolean("push_opt_in",true).putString("fcm_token",device).apply();runOnUiThread(()->{if(feedbackWanted)message("Aparelho vinculado. Teste a entrega.");});}}catch(Exception ex){runOnUiThread(()->{if(feedbackWanted)message(error(ex));});}});
        });
    }
    private void testPush(){
        String device=SessionStore.prefs(this).getString("fcm_token",null);if(device==null){message("Ative as notificações Android primeiro.");return;}
        String session=token;executor.execute(()->{try{JSONObject r=Api.post("/api/notifications/channels/test",session,new JSONObject().put("channel","native").put("token",device));runOnUiThread(()->{if(session.equals(token))message(r.optString("message"));});}catch(Exception e){runOnUiThread(()->{if(session.equals(token))message(error(e));});}});
    }
    private void markRead(){String session=token;executor.execute(()->{try{Api.post("/api/notifications/inbox/read",session,new JSONObject());runOnUiThread(()->{if(session.equals(token))refresh();});}catch(Exception e){runOnUiThread(()->message(error(e)));}});}
    private void logout(){
        final String old=token,device=SessionStore.prefs(this).getString("fcm_token",null);token=null;SessionStore.clear(this);
        if(firebaseReady()){FirebaseMessaging.getInstance().setAutoInitEnabled(false);FirebaseMessaging.getInstance().deleteToken();}
        if(device!=null)executor.execute(()->{try{Api.post("/api/notifications/native/unregister",old,new JSONObject().put("token",device));}catch(Exception ignored){}});
        if(old!=null)executor.execute(()->{try{Api.post("/api/auth/security/logout",old,new JSONObject());}catch(Exception ignored){}});
        loginPage();
    }
    @Override protected void onDestroy(){super.onDestroy();executor.shutdown();}
}
