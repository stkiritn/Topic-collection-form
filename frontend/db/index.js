const content = document.getElementById("content");
const notice = document.getElementById("notice");
const material_submit = document.getElementById("material_submit");
const form = document.getElementById("form");
const member = document.getElementById("memberId");



function showNotice(isSuccess){
    if(content.length === 0){
        notice.textContent = "内容を入力してください"
    }
    if(isSuccess == true){
        notice.textContent = "送信に成功しました";
    }

    if(isSuccess == falls)
    notice.style.display = "block";
}

material_submit.addEventListener("submit", async(event) => {
    event.preventDefault();

    metadata = buildMetadata();
    // エラー内応を削除
    notice.textContent ="";
    notice.style.display = "none";
    showNotice();

    material_submit.disabled = true;

    const res = await postDocuments([...metadata], metadata.value);
    if(!res.ok){

    }
    

})

function buildMetadata(){
    const formdata = new FormData(form);

    const member = toRequiredString(formdata.get("member"));
    const content = toRequiredString(formdata.get("content"));
    return ok({
        member,
        content
    })
}

/**
 * 必須の自由入力文字列を検証する
 * 空白のみの入力を弾くため，前後の空白を除去した値を返す
 * @returns 空文字の場合は`undefined`
 */

export function toRequiredString(data) {
    if (typeof data !== "string")
        return undefined;

    const trimmed = data.trim();
    return trimmed === "" ? undefined : trimmed;
}


