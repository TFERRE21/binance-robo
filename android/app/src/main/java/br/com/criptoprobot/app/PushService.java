package br.com.criptoprobot.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;

public class PushService extends FirebaseMessagingService {
    static final String CHANNEL="criptopro_alerts";
    static void channel(Context c){
        if(Build.VERSION.SDK_INT>=26){NotificationManager nm=c.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Alertas CriptoPro",NotificationManager.IMPORTANCE_HIGH));}
    }
    @Override public void onNewToken(String token){
        String session=SessionStore.load(this);
        if(session==null||!SessionStore.prefs(this).getBoolean("push_opt_in",false))return;
        try{Api.post("/api/notifications/native/register",session,new JSONObject().put("token",token));SessionStore.prefs(this).edit().putString("fcm_token",token).apply();}catch(Exception ignored){}
    }
    @Override public void onMessageReceived(RemoteMessage message){
        if(SessionStore.load(this)==null||!SessionStore.prefs(this).getBoolean("push_opt_in",false))return;
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
        channel(this);
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class).putExtra("alerts",true).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_notification).setContentTitle("CriptoPro · Alerta").setContentText("Abra o aplicativo para consultar a central.").setContentIntent(open).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE);
        getSystemService(NotificationManager.class).notify((int)(System.currentTimeMillis()%Integer.MAX_VALUE),b.build());
    }
}
