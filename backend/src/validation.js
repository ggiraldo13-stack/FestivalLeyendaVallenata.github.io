const { z } = require('zod');

const loginSchema = z.object({
    email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
    password: z.string().min(1).max(200)
}).strict();

const categorySchema = z.object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(160).default('')
}).strict();

const participantSchema = z.object({
    name: z.string().trim().min(1).max(100)
}).strict();

const judgeSchema = z.object({
    name: z.string().trim().min(1).max(100),
    specialty: z.string().trim().max(100).default('')
}).strict();

const voteSchema = z.object({
    document: z.string().trim().regex(/^\d{6,12}$/),
    participantId: z.string().uuid()
}).strict();

const uuidSchema = z.string().uuid();

module.exports = {
    categorySchema,
    judgeSchema,
    loginSchema,
    participantSchema,
    uuidSchema,
    voteSchema
};
