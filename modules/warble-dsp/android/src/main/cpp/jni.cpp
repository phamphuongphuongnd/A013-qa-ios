// JNI bridge: com.mandaglobalvn.warblebox.dsp.WarbleNative → cpp/engine.h.
// Settings travel as (effects: String[], params: float[4·layers] = pitch, speed, echo, volume…, ambience, level).
#include "engine.h"

#include <jni.h>

#include <string>
#include <vector>

namespace {

struct JStr {
	JNIEnv *env; jstring s; const char *c;
	JStr(JNIEnv *e, jstring js) : env(e), s(js), c(js ? e->GetStringUTFChars(js, nullptr) : nullptr) {}
	~JStr() { if (c) env->ReleaseStringUTFChars(s, c); }
};

// Owns the strings wb_settings points at.
struct Settings {
	std::vector<std::string> names;
	std::string ambience;
	wb_settings s{};
	Settings(JNIEnv *env, jobjectArray effects, jfloatArray params, jstring ambience_, jfloat level) {
		jsize n = effects ? env->GetArrayLength(effects) : 0;
		if (n > 2) n = 2;
		std::vector<float> p(8, 0.0f);
		if (params) {
			jsize pn = env->GetArrayLength(params);
			env->GetFloatArrayRegion(params, 0, pn < 8 ? pn : 8, p.data());
		}
		for (jsize i = 0; i < n; ++i) {
			auto js = static_cast<jstring>(env->GetObjectArrayElement(effects, i));
			{
				JStr c(env, js); // released before the local ref goes
				names.emplace_back(c.c ? c.c : "");
			}
			env->DeleteLocalRef(js);
		}
		{ JStr c(env, ambience_); ambience = c.c ? c.c : "none"; }
		s.layer_count = int(n);
		for (jsize i = 0; i < n; ++i)
			s.layers[i] = wb_layer{names[size_t(i)].c_str(), p[size_t(4 * i)], p[size_t(4 * i + 1)], p[size_t(4 * i + 2)], p[size_t(4 * i + 3)]};
		s.ambience = ambience.c_str();
		s.ambience_level = level;
	}
	const wb_settings *ptr() const { return &s; }
};

jlongArray longs(JNIEnv *env, std::initializer_list<jlong> v) {
	jlongArray a = env->NewLongArray(jsize(v.size()));
	env->SetLongArrayRegion(a, 0, jsize(v.size()), v.begin());
	return a;
}

wb_player *P(jlong h) { return reinterpret_cast<wb_player *>(static_cast<intptr_t>(h)); }

struct Progress { JNIEnv *env; jobject cb; jmethodID m; };
void onProgress(void *ctx, double f) { // same thread as the renderWav call
	auto *p = static_cast<Progress *>(ctx);
	p->env->CallVoidMethod(p->cb, p->m, f);
	if (p->env->ExceptionCheck()) p->env->ExceptionClear();
}

} // namespace

extern "C" {

#define FN(name) Java_com_mandaglobalvn_warblebox_dsp_WarbleNative_##name

// → [frames, rate, err]
JNIEXPORT jlongArray JNICALL FN(outputFrames)(JNIEnv *env, jobject, jstring src, jobjectArray effects, jfloatArray params,
                                               jstring ambience, jfloat level) {
	JStr s(env, src);
	Settings st(env, effects, params, ambience, level);
	int rate = 0, err = 0;
	int64_t f = wb_output_frames(s.c, st.ptr(), &rate, &err);
	return longs(env, {jlong(f), jlong(rate), jlong(err)});
}

// → [handle, err]
JNIEXPORT jlongArray JNICALL FN(playerOpen)(JNIEnv *env, jobject, jstring src, jobjectArray effects, jfloatArray params,
                                             jstring ambience, jfloat level, jlong startFrame, jstring cache) {
	JStr s(env, src), c(env, cache);
	Settings st(env, effects, params, ambience, level);
	int err = 0;
	wb_player *p = wb_player_open(s.c, st.ptr(), startFrame, c.c, &err);
	return longs(env, {jlong(reinterpret_cast<intptr_t>(p)), jlong(err)});
}

JNIEXPORT jint JNICALL FN(playerRate)(JNIEnv *, jobject, jlong h) { return wb_player_rate(P(h)); }
JNIEXPORT jlong JNICALL FN(playerTotal)(JNIEnv *, jobject, jlong h) { return wb_player_total(P(h)); }
JNIEXPORT jlong JNICALL FN(playerPosition)(JNIEnv *, jobject, jlong h) { return wb_player_position(P(h)); }
JNIEXPORT jlong JNICALL FN(playerRendered)(JNIEnv *, jobject, jlong h) { return wb_player_rendered(P(h)); }
JNIEXPORT jint JNICALL FN(playerError)(JNIEnv *, jobject, jlong h) { return wb_player_error(P(h)); }
JNIEXPORT jdouble JNICALL FN(playerFirstChunkMs)(JNIEnv *, jobject, jlong h) { return wb_player_first_chunk_ms(P(h)); }
JNIEXPORT void JNICALL FN(playerWait)(JNIEnv *, jobject, jlong h, jint ms) { wb_player_wait(P(h), ms); }
JNIEXPORT void JNICALL FN(playerSeek)(JNIEnv *, jobject, jlong h, jlong frame) { wb_player_seek(P(h), frame); }
JNIEXPORT void JNICALL FN(playerClose)(JNIEnv *, jobject, jlong h) { wb_player_close(P(h)); }

JNIEXPORT jint JNICALL FN(playerPull)(JNIEnv *env, jobject, jlong h, jshortArray out, jint n) {
	jsize cap = env->GetArrayLength(out);
	if (n > cap) n = cap;
	jshort *buf = env->GetShortArrayElements(out, nullptr);
	int k = wb_player_pull(P(h), reinterpret_cast<int16_t *>(buf), n);
	env->ReleaseShortArrayElements(out, buf, 0);
	return k;
}

// → [err, frames, rate]; progress → listener.onProgress(double)
JNIEXPORT jlongArray JNICALL FN(renderWav)(JNIEnv *env, jobject, jstring src, jobjectArray effects, jfloatArray params,
                                            jstring ambience, jfloat level, jstring out, jobject listener) {
	JStr s(env, src), o(env, out);
	Settings st(env, effects, params, ambience, level);
	Progress pr{env, listener, nullptr};
	if (listener) pr.m = env->GetMethodID(env->GetObjectClass(listener), "onProgress", "(D)V");
	int64_t frames = 0;
	int rate = 0;
	wb_progress_fn fn = listener && pr.m ? &onProgress : nullptr;
	int err = wb_render_wav(s.c, st.ptr(), o.c, fn, &pr, &frames, &rate);
	return longs(env, {jlong(err), jlong(frames), jlong(rate)});
}

JNIEXPORT void JNICALL FN(cancelRenders)(JNIEnv *, jobject) { wb_cancel_renders(); }

// → null on error (err in out[0] of errOut)
JNIEXPORT jfloatArray JNICALL FN(peaks)(JNIEnv *env, jobject, jstring src, jint buckets, jintArray errOut) {
	JStr s(env, src);
	std::vector<float> v(size_t(buckets > 0 ? buckets : 0));
	int err = wb_peaks(s.c, buckets, v.data());
	jint e = err;
	if (errOut && env->GetArrayLength(errOut) > 0) env->SetIntArrayRegion(errOut, 0, 1, &e);
	if (err != WB_OK) return nullptr;
	jfloatArray a = env->NewFloatArray(jsize(v.size()));
	env->SetFloatArrayRegion(a, 0, jsize(v.size()), v.data());
	return a;
}

JNIEXPORT jfloat JNICALL FN(defaultEcho)(JNIEnv *env, jobject, jstring effect) {
	JStr e(env, effect);
	return wb_default_echo(e.c);
}

} // extern "C"
