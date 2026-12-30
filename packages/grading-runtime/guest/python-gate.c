/*
 * `_cove`: the four system calls of a session that Python cannot make in the
 * right order or with the right arguments. See confine.h. Any fault ends the
 * process, which the launcher sees as an unclear ending.
 */
#define _GNU_SOURCE
#define PY_SSIZE_T_CLEAN
#include <Python.h>
#include <fcntl.h>
#include "confine.h"

static PyObject *cove_confine(PyObject *self, PyObject *ignored) {
  (void)self;
  (void)ignored;
  program_filter();
  Py_RETURN_NONE;
}

/* 0 in the child, which then holds its own pipes and the program filter. */
static PyObject *cove_fork(PyObject *self, PyObject *ignored) {
  (void)self;
  (void)ignored;
  PyOS_BeforeFork();
  pid_t child = fork();
  if (child == 0) {
    own_pipes();
    program_filter();
    PyOS_AfterFork_Child();
    return PyLong_FromLong(0);
  }
  PyOS_AfterFork_Parent();
  if (child < 0) _exit(125);
  return PyLong_FromLong((long)child);
}

static PyObject *ended(PyObject *child, int options) {
  long pid = PyLong_AsLong(child);
  if (pid <= 1 || child_ended((pid_t)pid, options) != 0) _exit(125);
  Py_RETURN_NONE;
}
static PyObject *cove_wait(PyObject *self, PyObject *child) {
  (void)self;
  return ended(child, WNOWAIT);
}
static PyObject *cove_reap(PyObject *self, PyObject *child) {
  (void)self;
  return ended(child, 0);
}

static PyMethodDef methods[] = {
  {"confine", cove_confine, METH_NOARGS, NULL},
  {"fork", cove_fork, METH_NOARGS, NULL},
  {"wait", cove_wait, METH_O, NULL},
  {"reap", cove_reap, METH_O, NULL},
  {NULL, NULL, 0, NULL},
};
static struct PyModuleDef module = {
  .m_base = PyModuleDef_HEAD_INIT, .m_name = "_cove", .m_size = -1, .m_methods = methods,
};
PyMODINIT_FUNC PyInit__cove(void) { return PyModule_Create(&module); }
