// The JNI entry to Node. Built by `smrt-android build` against libnode.so.
#include <fcntl.h>
#include <jni.h>
#include <sys/syscall.h>
#include <unistd.h>

#include <cstring>
#include <string>
#include <vector>

namespace node {
int Start(int argc, char *argv[]);
}

namespace {
std::string text(JNIEnv *env, jstring value) {
  const char *chars = env->GetStringUTFChars(value, nullptr);
  std::string copy(chars);
  env->ReleaseStringUTFChars(value, chars);
  return copy;
}
}  // namespace

// Flush the filesystem that holds `path`, so a folder renamed into place after
// this is complete even if the phone loses power.
extern "C" JNIEXPORT jboolean JNICALL
Java_com_happyvertical_smrt_androidhost_Native_syncFilesystem(
    JNIEnv *env, jobject, jstring path) {
  int fd = open(text(env, path).c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (fd < 0) return JNI_FALSE;
  long result = syscall(SYS_syncfs, fd);
  close(fd);
  return result == 0 ? JNI_TRUE : JNI_FALSE;
}

// Run Node until it exits. Its output goes to `log`.
extern "C" JNIEXPORT jint JNICALL
Java_com_happyvertical_smrt_androidhost_Native_runNode(
    JNIEnv *env, jobject, jobjectArray arguments, jstring directory,
    jstring log) {
  int out = open(text(env, log).c_str(),
                 O_WRONLY | O_CREAT | O_TRUNC | O_APPEND | O_CLOEXEC, 0600);
  if (out < 0) return -1;
  dup2(out, STDOUT_FILENO);
  dup2(out, STDERR_FILENO);
  close(out);
  if (chdir(text(env, directory).c_str()) != 0) return -1;

  // Node requires its arguments in one contiguous block.
  int count = env->GetArrayLength(arguments);
  std::string block;
  std::vector<size_t> offsets;
  for (int i = 0; i < count; i++) {
    auto value =
        static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
    offsets.push_back(block.size());
    block += text(env, value);
    block.push_back('\0');
    env->DeleteLocalRef(value);
  }
  std::vector<char *> argv;
  for (size_t offset : offsets) argv.push_back(block.data() + offset);
  argv.push_back(nullptr);
  return node::Start(count, argv.data());
}
