package br.com.criptoprobot.app;

import org.json.JSONObject;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

final class Api {
    static final String BASE = "https://criptoprobot.com.br";
    static final class Failure extends Exception {
        final int status; final String code;
        Failure(int status, String message) { this(status,message,""); }
        Failure(int status, String message,String code) { super(message); this.status=status; this.code=code; }
    }
    static JSONObject get(String path,String token) throws Exception { return request("GET",path,token,null); }
    static JSONObject post(String path,String token,JSONObject body) throws Exception { return request("POST",path,token,body); }
    static JSONObject request(String method,String path,String token,JSONObject body) throws Exception {
        if(!path.startsWith("/api/") || path.contains("://")) throw new IllegalArgumentException("Endpoint inválido");
        HttpsURLConnection c=(HttpsURLConnection)new URL(BASE+path).openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(65000);c.setUseCaches(false);
        c.setRequestMethod(method);c.setRequestProperty("Accept","application/json");c.setRequestProperty("Cache-Control","no-store");
        if(token!=null&&!token.isEmpty())c.setRequestProperty("Authorization","Bearer "+token);
        try {
            if(body!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);c.setFixedLengthStreamingMode(bytes.length);try(java.io.OutputStream out=c.getOutputStream()){out.write(bytes);}}
            int status=c.getResponseCode();
            InputStream stream=status>=200&&status<300?c.getInputStream():c.getErrorStream();
            JSONObject result=new JSONObject();
            if(stream!=null){try(InputStream in=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){if(out.size()+n>5_000_000)throw new Failure(500,"Resposta muito grande.");out.write(buf,0,n);}try{result=new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));}catch(Exception ignored){}}}
            if(status<200||status>=300||!result.optBoolean("success",false))throw new Failure(status,result.optString("message","Não foi possível consultar o CriptoPro."),result.optString("code",""));
            return result;
        } finally {c.disconnect();}
    }
}
