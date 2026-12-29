# مقارنة أسعار تجميعة الكمبيوتر (Tagme3a)

تطبيق ويب لمقارنة أسعار قطع الكمبيوتر بين المحلات وحساب أفضل وأوفر تجميعة مختلطة، جاهز للنشر على **Vercel** مع حفظ دائم للبيانات.

## المميزات المضافة للنشر على Vercel والحفظ الدائم
- **API Serverless جاهزة على Vercel:**
  - `GET /api/state` و `PUT /api/state` لحفظ واسترجاع المحلات والأسعار واختيارات الأفضل (`bestPicks`) ووضع المقارنة (`mixMode`) والمحلات المحذوفة (`deletedSeeds`).
  - `GET /api/health` لمعرفة حالة التخزين الحالية.
- **حفظ دائم متعدد الطبقات:**
  - يدعم **Upstash Redis / Vercel KV** أو **GitHub Contents API** على Vercel بحيث لا تضيع أي بيانات جديدة أو معدّلة بعد الـ Restart أو Redeploy أو من أي متصفح/جهاز آخر (ولا تُحذف إلا إذا حذفتها بنفسك).
  - محلياً (`npm start`) يحفظ مباشرة في `all-stores.json` عبر كتابة ذرية (Atomic write).
  - المتصفح يحتفظ أيضاً بنسخة احتياطية في `localStorage` و `IndexedDB` مع مزامنة تلقائية عند عودة الاتصال أو تفعيل التخزين السحابي.

---

## التشغيل محلياً (Local)
```bash
npm start
```
ثم افتح `http://localhost:3000`. أي إضافة أو تعديل أو حذف يُحفظ مباشرة في `all-stores.json`.

لتشغيل الاختبارات:
```bash
npm test
```

---

## النشر على Vercel وتفعيل الحفظ الدائم

1. ادخل على [Vercel](https://vercel.com) واعمل **Import Project** للريبو `KirolosArian/test-eltagme3a`.
2. سيب إعدادات الـ Build زي ما هي (Framework: `Other`, Output Directory: `.`) واضغط **Deploy**.
3. **لتفعيل الحفظ الدائم على السيرفر (عشان الداتا متضيعش حتى لو فتحت من جهاز تاني أو عملت Restart/Redeploy):** اختر **طريقة واحدة** فقط:

### الطريقة الأولى (الأسهل - من جوه Vercel مباشرة): Upstash Redis
1. من صفحة المشروع في Vercel افتح تاب **Storage** (أو **Marketplace**) -> اختر **Upstash Redis** -> أنشئ قاعدة بيانات مجانية واربطها بالمشروع.
2. Vercel هيضيف `UPSTASH_REDIS_REST_URL` و `UPSTASH_REDIS_REST_TOKEN` (أو `KV_REST_API_URL` و `KV_REST_API_TOKEN`) أوتوماتيك.
3. اعمل **Redeploy** مرة واحدة من تاب Deployments.
4. بعدها أي محل تضيفه أو تعدله هيفضل محفوظ للأبد إلا لو حذفته بنفسك.

### الطريقة الثانية: الحفظ داخل نفس الـ GitHub Repo
1. من GitHub اعمل Personal Access Token (Fine-grained) بصلاحية `Contents: Read and write` على ريبو `test-eltagme3a`.
2. في Vercel -> **Settings** -> **Environment Variables** أضف:
   - `GITHUB_TOKEN` = التوكن بتاعك
   - (اختياري) `GITHUB_REPO` = `KirolosArian/test-eltagme3a`
   - (اختياري) `GITHUB_BRANCH` = `data` (فرع منفصل للداتا عشان التعديلات متعملش إعادة بناء للموقع كل مرة)
3. اعمل **Redeploy** مرة واحدة.
