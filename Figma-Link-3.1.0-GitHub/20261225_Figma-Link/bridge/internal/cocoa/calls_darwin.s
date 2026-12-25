#include "textflag.h"

// Raw C entry points. Addresses below are ABI0 addresses, never Go wrappers.
TEXT getClass<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_objc_getClass(SB)
TEXT getSel<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_sel_registerName(SB)
TEXT send<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_objc_msgSend(SB)
TEXT allocate<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_allocate(SB)
TEXT register<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_register(SB)
TEXT add<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_addMethod(SB)
TEXT getProtocol<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_getProtocol(SB)
TEXT addProtocol<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_addProtocol(SB)
TEXT openlib<>(SB),NOSPLIT|NOFRAME,$0-0
    JMP fl_dlopen(SB)

#ifdef GOARCH_amd64
#define PTR(x,off) MOVQ $x<>(SB), AX; MOVQ AX, off(CX)
// CGRect is passed on the stack on x86-64. Leave the integer arguments
// (style, backing, defer, or configuration) untouched.
TEXT rectangle<>(SB),NOSPLIT,$32-0
    MOVQ $0, 0(SP)
    MOVQ $0, 8(SP)
    MOVQ $0x4090900000000000, AX
    MOVQ AX, 16(SP)
    MOVQ $0x4085c00000000000, AX
    MOVQ AX, 24(SP)
    XORL AX, AX
    CALL fl_objc_msgSend(SB)
    RET
TEXT doubles<>(SB),NOSPLIT|NOFRAME,$0-0
    MOVQ DX, X0
    MOVQ CX, X1
    JMP fl_objc_msgSend(SB)
TEXT menu<>(SB),NOSPLIT|NOFRAME,$0-0
    MOVQ SI, ·menuSignal(SB)
    XORL AX, AX
    RET
TEXT script<>(SB),NOSPLIT|NOFRAME,$0-0
    MOVQ ·messageQueue(SB), DI
    MOVQ ·addObject(SB), SI
    MOVQ CX, DX
    JMP fl_objc_msgSend(SB)
#endif
#ifdef GOARCH_arm64
#define PTR(x,off) MOVD $x<>(SB), R0; MOVD R0, off(R1)
// On arm64 a CGRect is an aggregate of four FP64 arguments in d0-d3.
TEXT rectangle<>(SB),NOSPLIT|NOFRAME,$0-0
    // Go uses x27 as a temporary, but the macOS ABI preserves it.
    MOVD R27, R9
    FMOVD ZR, F0
    FMOVD ZR, F1
    FMOVD $(1060.0), F2
    FMOVD $(696.0), F3
    MOVD R9, R27
    JMP fl_objc_msgSend(SB)
TEXT doubles<>(SB),NOSPLIT|NOFRAME,$0-0
    FMOVD R2, F0
    FMOVD R3, F1
    JMP fl_objc_msgSend(SB)
TEXT menu<>(SB),NOSPLIT|NOFRAME,$0-0
    MOVD R27, R9
    MOVD R1, ·menuSignal(SB)
    MOVD R9, R27
    MOVD $0, R0
    RET
TEXT script<>(SB),NOSPLIT|NOFRAME,$0-0
    MOVD R27, R9
    MOVD ·messageQueue(SB), R0
    MOVD ·addObject(SB), R1
    MOVD R9, R27
    MOVD R3, R2
    JMP fl_objc_msgSend(SB)
#endif
TEXT ·entrypoints(SB),NOSPLIT,$0-8
#ifdef GOARCH_amd64
    MOVQ p+0(FP), CX
#endif
#ifdef GOARCH_arm64
    MOVD p+0(FP), R1
#endif
    PTR(getClass,0)
    PTR(getSel,8)
    PTR(send,16)
    PTR(allocate,24)
    PTR(register,32)
    PTR(add,40)
    PTR(getProtocol,48)
    PTR(addProtocol,56)
    PTR(openlib,64)
    PTR(rectangle,72)
    PTR(doubles,80)
    PTR(menu,88)
    PTR(script,96)
    RET
