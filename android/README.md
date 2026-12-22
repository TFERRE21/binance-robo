# CriptoPro Android

Aplicativo Android nativo (Java, SDK 36): login HTTPS, sessão criptografada no Android Keystore, carteira consolidada de Binance, Bybit (UTA), OKX (conta de negociação), KuCoin (Spot trade) e Bitget (Spot clássica), desempenho dos robôs, histórico de alertas e abertura do painel completo no navegador. Não executa ordens localmente. Os controles de trading permanecem no painel web autenticado. A negociação nas quatro outras corretoras depende de homologação e liberação pelo administrador; o app nativo permite consultar a carteira, não enviar ordens. O app usa o backend CriptoPro atualizado; não utiliza WebView.

## Compilar
- JDK 17, SDK Android 36 e Gradle 8.13.
- Dentro de `android`: `gradle :app:assembleDebug`. APK de teste em `app/build/outputs/apk/debug/app-debug.apk`.
- A workflow **CriptoPro Android** compila APK de teste; o artefato fica disponível em Actions. Não distribuir APK debug como versão de produção.
- Para Play Store, usar AAB assinado: configurar `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD` nos secrets do GitHub. Nunca versionar a chave. A workflow gera o artefato de publicação, mas não publica automaticamente.

## Firebase: notificações nativas
1. Criar/usar projeto Firebase com Cloud Messaging HTTP v1 habilitado.
2. Registrar o pacote Android `br.com.criptoprobot.app`, baixar `google-services.json`, incluir localmente em `android/app/` ou salvar conteúdo como secret `ANDROID_GOOGLE_SERVICES_JSON` no GitHub. Sem o arquivo, a compilação é possível e o aplicativo avisa que push não está configurado.
3. Criar uma conta de serviço dedicada com permissão de envio FCM e inserir o JSON **apenas no ambiente secreto do servidor**, em `FCM_SERVICE_ACCOUNT_JSON`. Não enviar esse JSON para o app ou GitHub.
4. Redeploy do backend, recompilar APK, instalar, entrar com conta de teste vigente/plano ativo, abrir Alertas e ativar/testar Android. O app solicita a permissão do sistema. FCM recebe aviso genérico; detalhes financeiros são autenticados no app.
5. Confirmação de aceitação pelo FCM não garante a exibição física; validar em dispositivo real antes de publicar.

## WhatsApp e e-mail
Alertas alternativos são opt-in no painel web; e-mail usa RESEND_API_KEY/MAIL_FROM já configurados. WhatsApp exige WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID e WHATSAPP_TEMPLATE_NAME (modelo aprovado com dois parâmetros de texto), opcionalmente WHATSAPP_TEMPLATE_LANGUAGE e WHATSAPP_GRAPH_VERSION. Os canais externos enviam aviso e link seguro, sem saldo/trades no texto externo. Limite de 60 mensagens por canal/usuário em 24h e um teste por minuto, para evitar abuso/custo.
