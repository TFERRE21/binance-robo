const loginForm = document.getElementById("loginForm");
const message = document.getElementById("message");

document.getElementById("email").addEventListener("input",()=>{
  const field=document.getElementById("loginMfaCode");if(field){field.value="";field.required=false;document.getElementById("cpLoginMfa").hidden=true;}
});
loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;

  if (!email || !password) {
    message.textContent = "Informe seu e-mail e sua senha.";
    return;
  }

  const submit=loginForm.querySelector('button[type=submit]');
  if(submit.disabled)return;
  submit.disabled=true;
  message.textContent = "Entrando...";

  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email,
        password,
        code: document.getElementById("loginMfaCode")?.value.trim() || ""
      })
    });

    const data = await response.json();

    if (!response.ok || !data.success) {
      if(data.code==='MFA_REQUIRED'||data.code==='MFA_INVALID'){
        document.getElementById('cpLoginMfa').hidden=false;
        const field=document.getElementById('loginMfaCode');field.required=true;field.value='';field.focus();
      }
      message.textContent =
        data.message || "Não foi possível realizar o login.";
      return;
    }

    // ======================================================
    // SALVAR AUTENTICAÇÃO
    // ======================================================

    localStorage.setItem("token", data.token);

    // Salvar também os dados básicos do usuário
    if (data.user) {
      localStorage.setItem(
        "criptopro_user",
        JSON.stringify(data.user)
      );
    }

    // ======================================================
    // APÓS O LOGIN
    // ======================================================
    //
    // O usuário NÃO vai mais diretamente para o dashboard.
    //
    // Primeiro ele deverá escolher um plano.
    //
    // Depois vamos conectar:
    //
    // PLANO
    //   ↓
    // PAGAMENTO
    //   ↓
    // CONFIRMAÇÃO
    //   ↓
    // LIBERAÇÃO DO DASHBOARD
    //
    // ======================================================

    window.location.href = "/planos.html";

  } catch (error) {

    console.error("ERRO NO LOGIN:", error);

    message.textContent =
      "Erro de conexão com o servidor.";

  } finally {submit.disabled=false;}
});
